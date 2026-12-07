import { randomUUID } from "node:crypto";
import {
  DuplicateProductNameError,
  EmailTakenError,
  type AuthStore,
  type CartLine,
  type CartProduct,
  type CartStore,
  type CustomerRecord,
  type DeliveryStore,
  type ManagedProduct,
  type ManagerAuditEntry,
  type ManagerDelivery,
  type RefundResult,
  CheckoutError,
  PaymentAlreadyUsedError,
  quoteFromLines,
  type OrderRecord,
  type OrderStore,
  type ProductStore,
  type SavedAddress,
  type User,
  DEFAULT_DELIVERY_SETTINGS,
  type SettingsStore,
} from "../src/store.js";

export function createMemorySettingsStore() {
  let settings = { ...DEFAULT_DELIVERY_SETTINGS };
  let robotBase = { latitude: 37.3382, longitude: -121.8863 };
  const settingsStore: SettingsStore = {
    async get() { return { ...settings }; },
    async update(next) { settings = { ...next }; return { ...settings }; },
    async getRobotBase() { return { ...robotBase }; },
    async updateRobotBase(next) { robotBase = { ...next }; return { ...robotBase }; },
  };
  return { settingsStore };
}
// In-memory stand-ins for the Postgres stores, so tests run without a database.
export function createMemoryStore() {
  const users = new Map<string, User>();
  const sessions = new Map<string, { userId: string; expiresAt: Date }>();
  const resets = new Map<string, { userId: string; expiresAt: Date; used: boolean }>();

  const store: AuthStore = {
    async findUserByEmail(email) {
      return [...users.values()].find((u) => u.email.toLowerCase() === email.toLowerCase()) ?? null;
    },
    async recordFailedLogin(userId) {
      const user = users.get(userId);
      if (!user || (user.loginLockedUntil && user.loginLockedUntil > new Date())) return true;
      user.failedLoginAttempts += 1;
      if (user.failedLoginAttempts >= 10) {
        user.loginLockedUntil = new Date(Date.now() + 24 * 60 * 60 * 1000);
        await store.deleteUserSessions(userId);
        return true;
      }
      return false;
    },
    async resetFailedLogins(userId) {
      const user = users.get(userId);
      if (!user) return;
      user.failedLoginAttempts = 0;
      user.loginLockedUntil = null;
    },
    async listCustomers() {
      return [...users.values()]
        .filter((user) => user.role === "customer")
        .map((user): CustomerRecord => ({
          id: user.userId,
          firstName: user.firstName,
          lastName: user.lastName,
          email: user.email,
          phone: user.phone,
          accountStatus: user.accountStatus,
          createdAt: new Date("2026-01-01T00:00:00.000Z"),
        }));
    },
    async findCustomer(customerId) {
      const user = users.get(customerId);
      if (!user || user.role !== "customer") return null;
      return {
        id: user.userId,
        firstName: user.firstName,
        lastName: user.lastName,
        email: user.email,
        phone: user.phone,
        accountStatus: user.accountStatus,
        createdAt: new Date("2026-01-01T00:00:00.000Z"),
      };
    },
    async setCustomerAccountStatus(customerId, accountStatus) {
      const user = users.get(customerId);
      if (!user || user.role !== "customer") return null;
      user.accountStatus = accountStatus;
      return store.findCustomer(customerId);
    },
    async createUser(user) {
      if (await store.findUserByEmail(user.email)) throw new EmailTakenError();
      const created: User = {
        ...user,
        userId: randomUUID(),
        accountStatus: "active",
        failedLoginAttempts: 0,
        loginLockedUntil: null,
      };
      users.set(created.userId, created);
      return created;
    },
    async updatePassword(userId, passwordHash) {
      users.get(userId)!.passwordHash = passwordHash;
    },
    async createSession(userId, tokenHash, expiresAt) {
      sessions.set(tokenHash, { userId, expiresAt });
    },
    async findSessionUser(tokenHash) {
      const session = sessions.get(tokenHash);
      if (!session || session.expiresAt <= new Date()) return null;
      return users.get(session.userId) ?? null;
    },
    async deleteSession(tokenHash) {
      sessions.delete(tokenHash);
    },
    async deleteUserSessions(userId) {
      for (const [hash, session] of sessions) if (session.userId === userId) sessions.delete(hash);
    },
    async createResetToken(userId, tokenHash, expiresAt) {
      resets.set(tokenHash, { userId, expiresAt, used: false });
    },
    async consumeResetToken(tokenHash) {
      const reset = resets.get(tokenHash);
      if (!reset || reset.used || reset.expiresAt <= new Date()) return null;
      reset.used = true;
      return reset.userId;
    },
  };

  return { store, users };
}

export function createMemoryCartStore(products: CartProduct[]) {
  const productsById = new Map(products.map((product) => [product.productId, { ...product }]));
  // userId -> productId -> line
  const carts = new Map<string, Map<string, { cartItemId: string; quantity: number }>>();

  const cartStore: CartStore = {
    async findProduct(productId) {
      return productsById.get(productId) ?? null;
    },
    async listCartItems(userId) {
      return [...(carts.get(userId) ?? new Map()).entries()]
        .map(([productId, line]): CartLine => {
          const product = productsById.get(productId)!;
          return {
            cartItemId: line.cartItemId,
            productId,
            name: product.name,
            category: product.category,
            unit: product.unit,
            price: product.price,
            weightLbs: product.weightLbs,
            quantityInStock: product.quantityInStock,
            quantity: line.quantity,
            active: product.active,
          };
        })
        .sort((a, b) => a.name.localeCompare(b.name));
    },
    async setCartItemQuantity(userId, productId, quantity) {
      const cart = carts.get(userId) ?? new Map();
      carts.set(userId, cart);
      const existing = cart.get(productId);
      cart.set(productId, { cartItemId: existing?.cartItemId ?? randomUUID(), quantity });
    },
    async removeCartItem(userId, productId) {
      carts.get(userId)?.delete(productId);
    },
  };

  return { cartStore, products: productsById, carts };
}

export function createMemoryOrderStore({ cartStore, products, carts }: ReturnType<typeof createMemoryCartStore>, settingsStore?: SettingsStore) {
  const orders: (OrderRecord & { userId: string; address: SavedAddress })[] = [];
  const usedPayments = new Set<string>();

  async function pricedLines(userId: string) {
    const lines = await cartStore.listCartItems(userId);
    return lines.map((line) => {
      const product = products.get(line.productId)!;
      return {
        name: line.name,
        price: line.price,
        unitCost: product.unitCost ?? null,
        weight: line.weightLbs,
        stock: product.quantityInStock,
        active: product.active,
        quantity: line.quantity,
      };
    });
  }

  const orderStore: OrderStore = {
    async getLatestAddress(userId) {
      const latestOrder = [...orders].reverse().find((order) => order.userId === userId);
      return latestOrder ? { ...latestOrder.address } : null;
    },
    async listAddresses(userId) {
      const seen = new Set<string>();
      return [...orders].reverse().filter((order) => order.userId === userId).map((order) => order.address)
        .filter((address) => {
          const key = `${address.street}|${address.city}|${address.zipCode}`.toLowerCase();
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        })
        .slice(0, 5)
        .map((address) => ({ ...address, deliveryInstructions: "" }));
    },
    async quoteOrder(userId) {
      return quoteFromLines(await pricedLines(userId), await settingsStore?.get() ?? DEFAULT_DELIVERY_SETTINGS);
    },
    async placeOrder(userId, address, payment) {
      if (usedPayments.has(payment.paymentIntentId)) throw new PaymentAlreadyUsedError("This payment was already used for an order. Check your orders page.");
      const lines = await cartStore.listCartItems(userId);
      const { subtotal, deliveryFee, grandTotal, totalWeight } = quoteFromLines(await pricedLines(userId), await settingsStore?.get() ?? DEFAULT_DELIVERY_SETTINGS);
      if (Math.round(grandTotal * 100) !== payment.amountCents) {
        throw new CheckoutError("Your cart total changed. Refresh checkout and pay again.");
      }
      const order = {
        userId,
        address: { ...address },
        orderId: randomUUID(),
        createdAt: new Date(),
        orderStatus: "placed",
        paymentStatus: "paid",
        subtotal,
        deliveryFee,
        grandTotal,
        totalWeight,
        items: lines.map((line) => ({
          orderItemId: randomUUID(),
          productId: line.productId,
          productName: line.name,
          quantity: line.quantity,
          priceAtPurchase: line.price,
          weightAtPurchase: line.weightLbs,
        })),
      };
      for (const line of lines) products.get(line.productId)!.quantityInStock -= line.quantity;
      carts.delete(userId);
      orders.push(order);
      usedPayments.add(payment.paymentIntentId);
      const { userId: _userId, ...record } = order;
      return record;
    },
    async listOrders(userId) {
      return orders
        .filter((order) => order.userId === userId)
        .reverse()
        .map(({ userId: _userId, address: _address, ...record }) => record);
    },
    async listAllOrders(limit = 500) {
      return [...orders]
        .reverse()
        .slice(0, limit)
        .map(({ address: _address, ...record }) => record);
    },
  };

  return { orderStore };
}

// Categories are keyed "cat-<name>". Stock changes and price changes are kept in
// `transactions` and `priceHistory` so tests can check what was logged.
export function createMemoryProductStore({ products }: ReturnType<typeof createMemoryCartStore>) {
  const sameName = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();
  function assertNameFree(name: string, exceptProductId: string | null) {
    for (const product of products.values()) {
      if (product.productId !== exceptProductId && sameName(product.name) === sameName(name)) {
        throw new DuplicateProductNameError(name);
      }
    }
  }
  const descriptions = new Map<string, string>();
  const categories = new Map<string, string>(
    [...products.values()].map((product) => [`cat-${product.category}`, product.category]),
  );
  const transactions: { id: string; userId: string; productId: string; quantityChanged: number; quantityAfterChange: number; reason: string; type: string; createdAt: Date }[] = [];
  const priceHistory: { id: string; productId: string; changedBy: string; oldPrice: number; newPrice: number; createdAt: Date }[] = [];
  const auditLog: ManagerAuditEntry[] = [];
  const actorName = (userId: string) => (userId ? "Manager" : null);

  const managed = (product: CartProduct): ManagedProduct => {
    const { productId, ...rest } = product;
    return {
      ...rest,
      id: productId,
      description: descriptions.get(productId) ?? "",
      imageUrl: null,
      categoryId: `cat-${product.category}`,
      unitCost: product.unitCost ?? null,
    };
  };
  const byCategoryThenName = (a: ManagedProduct, b: ManagedProduct) =>
    a.category.localeCompare(b.category) || a.name.localeCompare(b.name);

  const productStore: ProductStore = {
    async listProducts() {
      return [...products.values()]
        .filter((product) => product.active)
        .map((product) => {
          const { categoryId: _categoryId, active: _active, unitCost: _unitCost, ...catalog } = managed(product);
          return catalog;
        })
        .sort(byCategoryThenName);
    },
    async listManagedProducts() {
      return [...products.values()].map(managed).sort((a, b) => Number(b.active) - Number(a.active) || byCategoryThenName(a, b));
    },
    async listCategories() {
      return [...categories].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
    },
    async createProduct(userId, input) {
      assertNameFree(input.name, null);
      const productId = randomUUID();
      products.set(productId, {
        productId,
        name: input.name,
        category: categories.get(input.categoryId)!,
        unit: input.unit,
        price: input.price,
        unitCost: input.unitCost,
        weightLbs: input.weightLbs,
        quantityInStock: input.quantityInStock,
        active: true,
      });
      descriptions.set(productId, input.description);
      if (input.quantityInStock > 0) {
        transactions.push({
          id: randomUUID(), userId, productId, quantityChanged: input.quantityInStock,
          quantityAfterChange: input.quantityInStock, reason: "Initial stock", type: "restock", createdAt: new Date(),
        });
      }
      auditLog.push({
        id: randomUUID(), source: "audit", createdAt: new Date(), actorName: actorName(userId),
        summary: `Added product ${input.name}`, tableName: "Product", recordId: productId,
      });
      return managed(products.get(productId)!);
    },
    async updateProduct(userId, productId, changes) {
      const product = products.get(productId);
      if (!product) return null;
      if (changes.name !== undefined) assertNameFree(changes.name, productId);
      if (changes.price !== undefined && changes.price !== product.price) {
        priceHistory.push({
          id: randomUUID(), productId, changedBy: userId, oldPrice: product.price,
          newPrice: changes.price, createdAt: new Date(),
        });
        auditLog.push({
          id: randomUUID(), source: "audit", createdAt: new Date(), actorName: actorName(userId),
          summary: `${product.name}: price $${product.price.toFixed(2)} → $${changes.price.toFixed(2)}`,
          tableName: "Product", recordId: productId,
        });
      }
      const { categoryId, description, ...rest } = changes;
      Object.assign(product, rest);
      if (categoryId !== undefined) product.category = categories.get(categoryId)!;
      if (description !== undefined) descriptions.set(productId, description);
      return managed(product);
    },
    async adjustStock(productId, adjustment, change) {
      const product = products.get(productId);
      if (!product) return { status: "not-found" };
      const nextQuantity = product.quantityInStock + adjustment;
      if (nextQuantity < 0) return { status: "insufficient-stock" };
      if (nextQuantity > 2147483647) return { status: "maximum-stock" };
      product.quantityInStock = nextQuantity;
      transactions.push({
        id: randomUUID(), userId: change.userId, productId, quantityChanged: adjustment,
        quantityAfterChange: nextQuantity, reason: change.reason,
        type: adjustment > 0 ? "restock" : "removal", createdAt: new Date(),
      });
      return { status: "updated", quantityInStock: nextQuantity };
    },
    async getProductHistory(productId, limit = 50) {
      if (!products.has(productId)) return null;
      const newestFirst = <T extends { createdAt: Date }>(a: T, b: T) => b.createdAt.getTime() - a.createdAt.getTime();
      return {
        // Reversed first so entries saved in the same millisecond still come out newest first.
        prices: [...priceHistory].reverse()
          .filter((entry) => entry.productId === productId)
          .sort(newestFirst)
          .slice(0, limit)
          .map((entry) => ({ changedAt: entry.createdAt, oldPrice: entry.oldPrice, newPrice: entry.newPrice, changedBy: actorName(entry.changedBy) })),
        stock: [...transactions].reverse()
          .filter((entry) => entry.productId === productId)
          .sort(newestFirst)
          .slice(0, limit)
          .map((entry) => ({
            createdAt: entry.createdAt, type: entry.type, quantityChanged: entry.quantityChanged,
            quantityAfterChange: entry.quantityAfterChange, reason: entry.reason || null, changedBy: actorName(entry.userId),
          })),
      };
    },
    async listManagerAudit(limit = 100) {
      const take = Math.min(Math.max(Math.trunc(limit), 1), 500);
      const prices: ManagerAuditEntry[] = priceHistory.map((entry) => {
        const product = products.get(entry.productId);
        return {
          id: `price-${entry.id}`,
          source: "price" as const,
          createdAt: entry.createdAt,
          actorName: actorName(entry.changedBy),
          summary: `${product?.name ?? "Product"}: price $${entry.oldPrice.toFixed(2)} → $${entry.newPrice.toFixed(2)}`,
          tableName: "Product",
          recordId: entry.productId,
        };
      });
      const stocks: ManagerAuditEntry[] = transactions.map((entry) => {
        const product = products.get(entry.productId);
        const signed = entry.quantityChanged > 0 ? `+${entry.quantityChanged}` : `${entry.quantityChanged}`;
        return {
          id: entry.id,
          source: "stock" as const,
          createdAt: entry.createdAt,
          actorName: actorName(entry.userId),
          summary: `${product?.name ?? "Product"}: ${entry.type} ${signed} (now ${entry.quantityAfterChange}) — ${entry.reason}`,
          tableName: "Product",
          recordId: entry.productId,
        };
      });
      return [...auditLog, ...prices, ...stocks]
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .slice(0, take);
    },
  };

  return { productStore, transactions, priceHistory, auditLog };
}

export type MemoryRefundableOrder = {
  orderId: string;
  customerName: string;
  paymentStatus: "paid" | "refunded";
  orderStatus: "placed" | "out_for_delivery" | "completed" | "cancelled";
  /** Non-cancelled delivery means the order is on a robot run. */
  activeDelivery: boolean;
  items: { productId: string; quantity: number }[];
  /** The saved payment reference, such as a Stripe PaymentIntent id. */
  paymentReference?: string | null;
};

/** In-memory deliveries + refund/restock so API tests can assert stock returns. */
export function createMemoryDeliveryStore(
  products: Map<string, CartProduct>,
  seedOrders: MemoryRefundableOrder[] = [],
) {
  const orders = new Map(seedOrders.map((order) => [order.orderId, { ...order, items: order.items.map((item) => ({ ...item })) }]));
  const transactions: { userId: string; productId: string; quantityChanged: number; quantityAfterChange: number; reason: string }[] = [];

  const deliveryStore: DeliveryStore = {
    async listDeliveries(): Promise<ManagerDelivery[]> {
      return [...orders.values()]
        .filter((order) => order.paymentStatus === "paid")
        .map((order) => ({
          orderId: order.orderId,
          customerName: order.customerName,
          deliveryProgress: order.activeDelivery ? "en_route" : "Awaiting dispatch",
          eta: null,
          arrivedAt: null,
          totalWeight: order.items.reduce((sum, item) => sum + item.quantity * (item.weightAtPurchase ?? 0), 0),
          itemCount: order.items.reduce((sum, item) => sum + item.quantity, 0),
          addressLocated: true,
          robotName: null,
          stopNumber: null,
        }));
    },

    async refundOrder(managerUserId, orderId, refundPayment): Promise<RefundResult> {
      const order = orders.get(orderId);
      if (!order) return "not-found";
      if (order.paymentStatus === "refunded" || order.orderStatus === "cancelled") return "already-refunded";
      if (order.paymentStatus !== "paid") return "not-found";
      if (order.orderStatus === "completed") return "already-completed";
      if (order.activeDelivery) return "already-dispatched";

      // Like the database store: if the card refund fails, nothing changes.
      if (refundPayment) await refundPayment(order.paymentReference ?? null);

      for (const item of order.items) {
        const product = products.get(item.productId);
        if (!product) throw new Error(`Missing product ${item.productId}`);
        product.quantityInStock += item.quantity;
        transactions.push({
          userId: managerUserId,
          productId: item.productId,
          quantityChanged: item.quantity,
          quantityAfterChange: product.quantityInStock,
          reason: `Refund order ${orderId}`,
        });
      }

      order.paymentStatus = "refunded";
      order.orderStatus = "cancelled";
      return "refunded";
    },
  };

  return { deliveryStore, orders, transactions };
}
