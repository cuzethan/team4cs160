import bcrypt from "bcryptjs";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import {
  createMemoryCartStore,
  createMemoryDeliveryStore,
  createMemoryOrderStore,
  createMemoryProductStore,
  createMemoryStore,
} from "./memoryStores.js";

const APPLES = "00000000-0000-4000-8000-000000000001";

async function managerAgent(app: ReturnType<typeof createApp>, memory: ReturnType<typeof createMemoryStore>) {
  await memory.store.createUser({
    firstName: "Max",
    lastName: "Boss",
    phone: "408-555-0110",
    email: "manager@ofs.com",
    passwordHash: await bcrypt.hash("manager123", 4),
    role: "admin",
    questionChoice: "What was the name of your last pet?",
    answerHash: "unused",
  });
  const manager = request.agent(app);
  await manager.post("/api/auth/login").send({
    email: "manager@ofs.com",
    password: "manager123",
    role: "manager",
  });
  return manager;
}

describe("manager deliveries API", () => {
  it("lets managers add, retire, and restore a robot", async () => {
    const memory = createMemoryStore();
    const cart = createMemoryCartStore([]);
    const robot = {
      robotId: "00000000-0000-4000-8000-000000000010",
      robotName: "Demo Robot 2",
      status: "available",
      maximumOrders: 10,
      maximumWeight: 200,
      currentLatitude: 37.3382,
      currentLongitude: -121.8863,
      lastUpdated: new Date(),
    };
    const createRobot = vi.fn(async () => robot);
    const retireRobot = vi.fn(async () => "updated" as const);
    const restoreRobot = vi.fn(async () => "updated" as const);
    const app = createApp({
      store: memory.store,
      cartStore: cart.cartStore,
      orderStore: createMemoryOrderStore(cart).orderStore,
      productStore: createMemoryProductStore(cart).productStore,
      salesStore: { listSales: async () => [], listSalesAnalytics: async () => ({ profitBuckets: [], items: [], categories: [], deliveryFees: { collected: 0, ordersWithFee: 0 } }) },
      deliveryStore: { listDeliveries: async () => [], createRobot, retireRobot, restoreRobot },
      appUrl: "http://localhost:5173",
      secureCookies: false,
      checkDatabase: async () => {},
    });

    const manager = await managerAgent(app, memory);
    await expect(manager.post("/api/manager/deliveries/robots")).resolves.toMatchObject({ status: 201 });
    expect(createRobot).toHaveBeenCalledOnce();

    const retired = await manager.post(`/api/manager/deliveries/robots/${robot.robotId}/retire`);
    expect(retired.status).toBe(200);
    expect(retired.body).toEqual({ robotId: robot.robotId, status: "disabled" });
    expect(retireRobot).toHaveBeenCalledWith(robot.robotId);

    const restored = await manager.post(`/api/manager/deliveries/robots/${robot.robotId}/restore`);
    expect(restored.status).toBe(200);
    expect(restored.body).toEqual({ robotId: robot.robotId, status: "available" });
    expect(restoreRobot).toHaveBeenCalledWith(robot.robotId);
  });

  it("explains duplicate robot names", async () => {
    const memory = createMemoryStore();
    const cart = createMemoryCartStore([]);
    const createRobot = vi.fn(async () => { throw { code: "23505" }; });
    const app = createApp({
      store: memory.store,
      cartStore: cart.cartStore,
      orderStore: createMemoryOrderStore(cart).orderStore,
      productStore: createMemoryProductStore(cart).productStore,
      salesStore: { listSales: async () => [], listSalesAnalytics: async () => ({ profitBuckets: [], items: [], categories: [], deliveryFees: { collected: 0, ordersWithFee: 0 } }) },
      deliveryStore: { listDeliveries: async () => [], createRobot },
      appUrl: "http://localhost:5173",
      secureCookies: false,
      checkDatabase: async () => {},
    });
    const manager = await managerAgent(app, memory);
    const response = await manager.post("/api/manager/deliveries/robots").send({
      robotId: "00000000-0000-4000-8000-000000000011",
      robotName: "Demo Robot 1",
    });
    expect(response.status).toBe(409);
    expect(response.body.error).toBe('A robot named "Demo Robot 1" already exists.');
  });

  it("restricts delivery data to managers and returns order progress", async () => {
    const memory = createMemoryStore();
    const cart = createMemoryCartStore([]);
    const deliveries = [{
      orderId: "order-1",
      customerName: "Lee Nguyen",
      deliveryProgress: "Awaiting dispatch",
      eta: null,
      arrivedAt: null,
      totalWeight: 3.5,
      itemCount: 4,
      addressLocated: false,
      robotName: null,
      stopNumber: null,
    }];
    const listDeliveries = vi.fn(async () => deliveries);
    const app = createApp({
      store: memory.store,
      cartStore: cart.cartStore,
      orderStore: createMemoryOrderStore(cart).orderStore,
      productStore: createMemoryProductStore(cart).productStore,
      salesStore: { listSales: async () => [], listSalesAnalytics: async () => ({ profitBuckets: [], items: [], categories: [], deliveryFees: { collected: 0, ordersWithFee: 0 } }) },
      deliveryStore: { listDeliveries },
      appUrl: "http://localhost:5173",
      secureCookies: false,
      checkDatabase: async () => {},
    });

    expect((await request(app).get("/api/manager/deliveries")).status).toBe(401);

    const customer = request.agent(app);
    await customer.post("/api/auth/register").send({
      firstName: "Lee",
      lastName: "Nguyen",
      phone: "408-555-0100",
      email: "lee@ofs.com",
      password: "carrots123",
      securityQuestion: "What was the name of your last pet?",
      securityAnswer: "Fluffy",
    });
    expect((await customer.get("/api/manager/deliveries")).status).toBe(403);

    const manager = await managerAgent(app, memory);
    const response = await manager.get("/api/manager/deliveries");
    expect(response.status).toBe(200);
    expect(response.body.deliveries).toEqual(deliveries);
    expect(listDeliveries).toHaveBeenCalledOnce();
  });

  it("lets managers recall a robot and reports a cancelled active run", async () => {
    const memory = createMemoryStore();
    const cart = createMemoryCartStore([]);
    const recallRobot = vi.fn(async () => ({ status: "returning" as const, returnRunId: "run-2", cancelledRunId: "run-1" }));
    const app = createApp({
      store: memory.store,
      cartStore: cart.cartStore,
      orderStore: createMemoryOrderStore(cart).orderStore,
      productStore: createMemoryProductStore(cart).productStore,
      salesStore: { listSales: async () => [], listSalesAnalytics: async () => ({ profitBuckets: [], items: [], categories: [], deliveryFees: { collected: 0, ordersWithFee: 0 } }) },
      deliveryStore: { listDeliveries: async () => [], recallRobot },
      appUrl: "http://localhost:5173",
      secureCookies: false,
      checkDatabase: async () => {},
    });

    const manager = await managerAgent(app, memory);
    const response = await manager.post("/api/manager/deliveries/robots/robot-1/recall");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ robotId: "robot-1", status: "returning", returnRunId: "run-2", cancelledRunId: "run-1" });
    expect(recallRobot).toHaveBeenCalledWith("robot-1");
  });

  it("prevents a recall when the robot is already at home base", async () => {
    const memory = createMemoryStore();
    const cart = createMemoryCartStore([]);
    const recallRobot = vi.fn(async () => ({ status: "already-at-base" as const, returnRunId: null, cancelledRunId: null }));
    const app = createApp({
      store: memory.store,
      cartStore: cart.cartStore,
      orderStore: createMemoryOrderStore(cart).orderStore,
      productStore: createMemoryProductStore(cart).productStore,
      salesStore: { listSales: async () => [], listSalesAnalytics: async () => ({ profitBuckets: [], items: [], categories: [], deliveryFees: { collected: 0, ordersWithFee: 0 } }) },
      deliveryStore: { listDeliveries: async () => [], recallRobot },
      appUrl: "http://localhost:5173",
      secureCookies: false,
      checkDatabase: async () => {},
    });

    const manager = await managerAgent(app, memory);
    const response = await manager.post("/api/manager/deliveries/robots/robot-1/recall");

    expect(response.status).toBe(409);
    expect(response.body.error).toBe("This robot is already at the configured home base.");
  });

  it("refunds an undispatched paid order and restocks its items", async () => {
    const memory = createMemoryStore();
    const cart = createMemoryCartStore([
      { productId: APPLES, name: "Gala Apples", category: "Fruits", unit: "lb", price: 1.49, unitCost: 0.8, weightLbs: 1, quantityInStock: 2, active: true },
    ]);
    const { deliveryStore, transactions } = createMemoryDeliveryStore(cart.products, [{
      orderId: "order-awaiting",
      customerName: "Lee Nguyen",
      paymentStatus: "paid",
      orderStatus: "placed",
      activeDelivery: false,
      items: [{ productId: APPLES, quantity: 3 }],
    }]);
    const app = createApp({
      store: memory.store,
      cartStore: cart.cartStore,
      orderStore: createMemoryOrderStore(cart).orderStore,
      productStore: createMemoryProductStore(cart).productStore,
      salesStore: { listSales: async () => [], listSalesAnalytics: async () => ({ profitBuckets: [], items: [], categories: [], deliveryFees: { collected: 0, ordersWithFee: 0 } }) },
      deliveryStore,
      appUrl: "http://localhost:5173",
      secureCookies: false,
      checkDatabase: async () => {},
    });
    const manager = await managerAgent(app, memory);

    const response = await manager.post("/api/manager/deliveries/order-awaiting/refund");
    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      orderId: "order-awaiting",
      paymentStatus: "refunded",
      orderStatus: "cancelled",
    });
    expect(cart.products.get(APPLES)?.quantityInStock).toBe(5);
    expect(transactions).toEqual([expect.objectContaining({
      productId: APPLES,
      quantityChanged: 3,
      quantityAfterChange: 5,
      reason: "Refund order order-awaiting",
    })]);
    expect((await manager.get("/api/manager/deliveries")).body.deliveries).toEqual([]);
  });

  describe("card refunds through Stripe", () => {
    function refundApp(paymentReference: string | null, payments?: Parameters<typeof createApp>[0]["payments"]) {
      const memory = createMemoryStore();
      const cart = createMemoryCartStore([
        { productId: APPLES, name: "Gala Apples", category: "Fruits", unit: "lb", price: 1.49, unitCost: 0.8, weightLbs: 1, quantityInStock: 2, active: true },
      ]);
      const delivery = createMemoryDeliveryStore(cart.products, [{
        orderId: "order-paid",
        customerName: "Lee Nguyen",
        paymentStatus: "paid",
        orderStatus: "placed",
        activeDelivery: false,
        items: [{ productId: APPLES, quantity: 3 }],
        paymentReference,
      }]);
      const app = createApp({
        store: memory.store,
        cartStore: cart.cartStore,
        orderStore: createMemoryOrderStore(cart).orderStore,
        productStore: createMemoryProductStore(cart).productStore,
        salesStore: { listSales: async () => [], listSalesAnalytics: async () => ({ profitBuckets: [], items: [], categories: [], deliveryFees: { collected: 0, ordersWithFee: 0 } }) },
        deliveryStore: delivery.deliveryStore,
        payments,
        appUrl: "http://localhost:5173",
        secureCookies: false,
        checkDatabase: async () => {},
      });
      return { app, memory, cart, delivery };
    }

    function fakePayments(refund: (id: string, reason?: "unplaced-order" | "manager-refund") => Promise<void>) {
      return {
        create: async () => ({ clientSecret: "unused" }),
        retrieveSucceeded: async () => null,
        retrieveFailure: async () => null,
        refund: vi.fn(refund),
      };
    }

    it("refunds the customer's card in Stripe when a manager refunds the order", async () => {
      const payments = fakePayments(async () => {});
      const { app, memory, cart, delivery } = refundApp("pi_test_123", payments);
      const manager = await managerAgent(app, memory);

      const response = await manager.post("/api/manager/deliveries/order-paid/refund");

      expect(response.status).toBe(200);
      expect(payments.refund).toHaveBeenCalledWith("pi_test_123", "manager-refund");
      expect(delivery.orders.get("order-paid")?.paymentStatus).toBe("refunded");
      expect(cart.products.get(APPLES)?.quantityInStock).toBe(5);
    });

    it("leaves the order and stock unchanged when Stripe refuses the refund", async () => {
      const payments = fakePayments(async () => { throw new Error("Card network unavailable."); });
      const { app, memory, cart, delivery } = refundApp("pi_test_123", payments);
      const manager = await managerAgent(app, memory);

      const response = await manager.post("/api/manager/deliveries/order-paid/refund");

      expect(response.status).toBe(502);
      expect(response.body.error).toMatch(/Stripe could not refund this payment, so the order was not changed/);
      expect(delivery.orders.get("order-paid")).toMatchObject({ paymentStatus: "paid", orderStatus: "placed" });
      expect(cart.products.get(APPLES)?.quantityInStock).toBe(2);
      expect(delivery.transactions).toEqual([]);
    });

    it("refuses a card refund when Stripe is not configured", async () => {
      const { app, memory, delivery } = refundApp("pi_test_123");
      const manager = await managerAgent(app, memory);

      const response = await manager.post("/api/manager/deliveries/order-paid/refund");

      expect(response.status).toBe(503);
      expect(response.body.error).toMatch(/Card refunds are not configured/);
      expect(delivery.orders.get("order-paid")?.paymentStatus).toBe("paid");
    });

    it("skips Stripe for demo payments that were never charged to a card", async () => {
      const payments = fakePayments(async () => {});
      const { app, memory, delivery } = refundApp("demo_4bc3a8ce", payments);
      const manager = await managerAgent(app, memory);

      const response = await manager.post("/api/manager/deliveries/order-paid/refund");

      expect(response.status).toBe(200);
      expect(payments.refund).not.toHaveBeenCalled();
      expect(delivery.orders.get("order-paid")?.paymentStatus).toBe("refunded");
    });
  });

  it("blocks refunds once an order is on a robot run", async () => {
    const memory = createMemoryStore();
    const cart = createMemoryCartStore([
      { productId: APPLES, name: "Gala Apples", category: "Fruits", unit: "lb", price: 1.49, unitCost: 0.8, weightLbs: 1, quantityInStock: 2, active: true },
    ]);
    const { deliveryStore } = createMemoryDeliveryStore(cart.products, [{
      orderId: "order-dispatched",
      customerName: "Lee Nguyen",
      paymentStatus: "paid",
      orderStatus: "out_for_delivery",
      activeDelivery: true,
      items: [{ productId: APPLES, quantity: 1 }],
    }]);
    const app = createApp({
      store: memory.store,
      cartStore: cart.cartStore,
      orderStore: createMemoryOrderStore(cart).orderStore,
      productStore: createMemoryProductStore(cart).productStore,
      salesStore: { listSales: async () => [], listSalesAnalytics: async () => ({ profitBuckets: [], items: [], categories: [], deliveryFees: { collected: 0, ordersWithFee: 0 } }) },
      deliveryStore,
      appUrl: "http://localhost:5173",
      secureCookies: false,
      checkDatabase: async () => {},
    });
    const manager = await managerAgent(app, memory);

    const response = await manager.post("/api/manager/deliveries/order-dispatched/refund");
    expect(response.status).toBe(409);
    expect(response.body.error).toMatch(/cancel the delivery run first/i);
    expect(cart.products.get(APPLES)?.quantityInStock).toBe(2);
  });

  it("rejects refunds for customers and missing orders", async () => {
    const memory = createMemoryStore();
    const cart = createMemoryCartStore([]);
    const refundOrder = vi.fn(async () => "not-found" as const);
    const app = createApp({
      store: memory.store,
      cartStore: cart.cartStore,
      orderStore: createMemoryOrderStore(cart).orderStore,
      productStore: createMemoryProductStore(cart).productStore,
      salesStore: { listSales: async () => [], listSalesAnalytics: async () => ({ profitBuckets: [], items: [], categories: [], deliveryFees: { collected: 0, ordersWithFee: 0 } }) },
      deliveryStore: { listDeliveries: async () => [], refundOrder },
      appUrl: "http://localhost:5173",
      secureCookies: false,
      checkDatabase: async () => {},
    });

    expect((await request(app).post("/api/manager/deliveries/missing/refund")).status).toBe(401);

    const customer = request.agent(app);
    await customer.post("/api/auth/register").send({
      firstName: "Lee",
      lastName: "Nguyen",
      phone: "408-555-0100",
      email: "lee@ofs.com",
      password: "carrots123",
      securityQuestion: "What was the name of your last pet?",
      securityAnswer: "Fluffy",
    });
    expect((await customer.post("/api/manager/deliveries/missing/refund")).status).toBe(403);

    const manager = await managerAgent(app, memory);
    const response = await manager.post("/api/manager/deliveries/missing/refund");
    expect(response.status).toBe(404);
    expect(response.body.error).toBe("Order not found.");
  });
});
