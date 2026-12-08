export type SalesRange = "today" | "week" | "month" | "all";

export type SalesBucket = {
  bucketStart: string;
  paidOrders: number;
  revenue: number;
};

export type SalesAnalytics = {
  profitBuckets: { bucketStart: string; profit: number; unknownCostQuantity: number }[];
  items: {
    productId: string;
    name: string;
    category: string;
    unit: string;
    quantity: number;
    revenue: number;
    cost: number | null;
    profit: number | null;
    unknownCostQuantity: number;
    currentStock: number;
    unitCost: number | null;
    currentPrice: number;
  }[];
  categories: { name: string; revenue: number }[];
  deliveryFees: { collected: number; ordersWithFee: number };
};

export async function fetchSalesAnalytics(range: SalesRange): Promise<SalesAnalytics> {
  let response: Response;
  try {
    response = await fetch(`/api/manager/sales/analytics?range=${range}`, { credentials: "same-origin" });
  } catch {
    throw new Error("Can't reach the server. Please try again.");
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error ?? "Unable to load sales analytics.");
  return data.analytics as SalesAnalytics;
}

export type DeliverySettings = { deliveryFee: number; freeDeliveryWeightThreshold: number; deliveryRadiusMiles: number };

async function settingsRequest(method: "GET" | "PUT", settings?: DeliverySettings): Promise<DeliverySettings> {
  let response: Response;
  try {
    response = await fetch("/api/settings", {
      method, credentials: "same-origin",
      headers: settings ? { "Content-Type": "application/json" } : undefined,
      body: settings ? JSON.stringify(settings) : undefined,
    });
  } catch {
    throw new Error("Can't reach the server. Please try again.");
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error ?? "Unable to save delivery settings.");
  return data as DeliverySettings;
}

export const fetchDeliverySettings = () => settingsRequest("GET");
export const saveDeliverySettings = (settings: DeliverySettings) => settingsRequest("PUT", settings);

export type RobotBaseLocation = { latitude: number; longitude: number };
async function robotBaseRequest(method: "GET" | "PUT", base?: RobotBaseLocation): Promise<RobotBaseLocation> {
  const response = await fetch("/api/settings/robot-base", { method, credentials: "same-origin", headers: base ? { "Content-Type": "application/json" } : undefined, body: base ? JSON.stringify(base) : undefined });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error ?? "Unable to save robot base location.");
  return data as RobotBaseLocation;
}
export const fetchRobotBaseLocation = () => robotBaseRequest("GET");
export const saveRobotBaseLocation = (base: RobotBaseLocation) => robotBaseRequest("PUT", base);

export type ManagerDelivery = {
  orderId: string;
  customerName: string;
  deliveryProgress: string;
  eta: string | null;
  arrivedAt: string | null;
  totalWeight: number;
  itemCount: number;
  addressLocated: boolean;
  robotName: string | null;
  stopNumber: number | null;
};

export type DispatchResult = {
  runs: { runId: string; robotId: string; orderIds: string[]; routeSource: "valhalla" | "approximate" }[];
  pendingOrderIds: string[];
  unresolvedAddressOrderIds: string[];
  outOfRangeOrderIds: string[];
  overCapacityOrderIds: string[];
  unavailableRobotIds: string[];
};

export type DeliveryRobot = {
  robotId: string;
  robotName: string;
  status: string;
  maximumOrders: number;
  maximumWeight: number;
  currentLatitude: number | null;
  currentLongitude: number | null;
  lastUpdated: string;
};

export type DeliveryRun = {
  runId: string;
  robotId: string;
  robotName: string;
  runType: "delivery" | "recall";
  status: string;
  routeDistanceMeters: number | null;
  estimatedDurationSeconds: number | null;
  routeGeometry: [number, number][] | null;
  routeSource: "valhalla" | "approximate" | null;
  startedAt: string | null;
  completedAt: string | null;
  stops: { orderId: string; stopNumber: number; status: string; eta: string | null; latitude: number | null; longitude: number | null; street: string; city: string; state: string; zipCode: string }[];
};

async function deliveryRequest<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api/manager/deliveries${path}`, { ...init, credentials: "same-origin" });
  } catch {
    throw new Error("Can't reach the server. Please try again.");
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error ?? "Unable to load delivery data.");
  return data as T;
}

export async function fetchDeliveryRobots() {
  return (await deliveryRequest<{ robots: DeliveryRobot[] }>("/robots")).robots;
}

export async function createDeliveryRobot(input: { robotId: string; robotName: string }) {
  return (await deliveryRequest<{ robot: DeliveryRobot }>("/robots", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  })).robot;
}

export function retireDeliveryRobot(robotId: string) {
  return deliveryRequest<{ robotId: string; status: string }>(
    `/robots/${encodeURIComponent(robotId)}/retire`,
    { method: "POST" },
  );
}

export function restoreDeliveryRobot(robotId: string) {
  return deliveryRequest<{ robotId: string; status: string }>(
    `/robots/${encodeURIComponent(robotId)}/restore`,
    { method: "POST" },
  );
}

export function deleteDeliveryRobot(robotId: string) {
  return deliveryRequest<{ robotId: string; status: string }>(
    `/robots/${encodeURIComponent(robotId)}`,
    { method: "DELETE" },
  );
}

export async function fetchDeliveryRuns() {
  return (await deliveryRequest<{ runs: DeliveryRun[] }>("/runs")).runs;
}

export function cancelDeliveryRun(runId: string) {
  return deliveryRequest<{ runId: string; status: string }>(`/runs/${encodeURIComponent(runId)}/cancel`, { method: "POST" });
}

export function recallDeliveryRobot(robotId: string) {
  return deliveryRequest<{ robotId: string; status: string; returnRunId: string | null; cancelledRunId: string | null }>(
    `/robots/${encodeURIComponent(robotId)}/recall`,
    { method: "POST" },
  );
}

// With an order id, dispatches just that order; otherwise every paid order waiting in the queue.
export async function dispatchDeliveries(orderId?: string): Promise<DispatchResult> {
  let response: Response;
  try {
    response = await fetch("/api/manager/deliveries/dispatch", {
      method: "POST",
      credentials: "same-origin",
      headers: orderId ? { "Content-Type": "application/json" } : undefined,
      body: orderId ? JSON.stringify({ orderId }) : undefined,
    });
  } catch {
    throw new Error("Can't reach the server. Please try again.");
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error ?? "Unable to dispatch paid orders.");
  return data as DispatchResult;
}

export async function fetchDeliveries(): Promise<ManagerDelivery[]> {
  let response: Response;
  try {
    response = await fetch("/api/manager/deliveries", { credentials: "same-origin" });
  } catch {
    throw new Error("Can't reach the server. Please try again.");
  }

  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error ?? "Unable to load deliveries.");
  return data.deliveries as ManagerDelivery[];
}

export async function refundDeliveryOrder(orderId: string) {
  return deliveryRequest<{ orderId: string; paymentStatus: string; orderStatus: string }>(
    `/${encodeURIComponent(orderId)}/refund`,
    { method: "POST" },
  );
}
export async function fetchSales(range: SalesRange) {
  let response: Response;
  try {
    response = await fetch(`/api/manager/sales?range=${range}`, { credentials: "same-origin" });
  } catch {
    throw new Error("Can't reach the server. Please try again.");
  }

  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error ?? "Unable to load sales data.");
  return data.sales as SalesBucket[];
}

export type ManagedProduct = {
  id: string;
  name: string;
  category: string;
  categoryId: string | null;
  description: string;
  price: number;
  unitCost: number | null;
  weightLbs: number;
  unit: string;
  quantityInStock: number;
  imageUrl: string | null;
  active: boolean;
};

export type ProductCategory = { id: string; name: string };

export type ProductInput = {
  name: string;
  description: string;
  price: number;
  unitCost: number;
  weightLbs: number;
  unit: string;
  categoryId: string;
};

async function inventoryRequest<T>(method: "GET" | "POST" | "PATCH", path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api/manager/inventory${path}`, {
      method,
      credentials: "same-origin",
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error("Can't reach the server. Please try again.");
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error ?? "Unable to update the product catalog.");
  return data as T;
}

// Every product, including deactivated ones, plus the categories a product can be in.
export const fetchManagedInventory = () =>
  inventoryRequest<{ products: ManagedProduct[]; categories: ProductCategory[] }>("GET", "");

export async function createProduct(product: ProductInput & { quantityInStock: number }) {
  return (await inventoryRequest<{ product: ManagedProduct }>("POST", "", product)).product;
}

export async function updateProduct(productId: string, changes: Partial<ProductInput> & { active?: boolean }) {
  return (await inventoryRequest<{ product: ManagedProduct }>("PATCH", `/${encodeURIComponent(productId)}`, changes)).product;
}

export type ManagerAuditEntry = {
  id: string;
  source: "audit" | "price" | "stock";
  createdAt: string;
  actorName: string | null;
  summary: string;
  tableName: string | null;
  recordId: string | null;
};

export async function fetchManagerAudit(limit = 100): Promise<ManagerAuditEntry[]> {
  const data = await inventoryRequest<{ entries: ManagerAuditEntry[] }>(
    "GET",
    `/audit?limit=${encodeURIComponent(String(limit))}`,
  );
  return data.entries;
}

export type StockStatus = "out" | "low" | "slow" | "ok";

export type InventoryReport = {
  range: SalesRange;
  rangeDays: number;
  summary: {
    stockValue: number;
    retailValue: number;
    productsWithoutCost: number;
    outOfStock: number;
    lowStock: number;
    slowMovers: number;
  };
  products: {
    productId: string;
    name: string;
    category: string;
    unit: string;
    active: boolean;
    quantityInStock: number;
    price: number;
    unitCost: number | null;
    stockValue: number | null;
    unitsSold: number;
    revenue: number;
    lastSoldAt: string | null;
    daysOfStockLeft: number | null;
    status: StockStatus;
  }[];
  movements: { type: "restock" | "removal" | "sale" | "refund"; reason: string | null; quantity: number; count: number }[];
  categories: { category: string; revenue: number; previousRevenue: number | null }[];
};

export type FailedPaymentsReport = {
  range: SalesRange;
  summary: { count: number; previousCount: number | null; amount: number; customers: number };
  reasons: { reason: string; count: number }[];
  payments: {
    id: string;
    customerName: string;
    customerEmail: string;
    amount: number;
    failureCode: string | null;
    declineCode: string | null;
    message: string;
    failedAt: string;
  }[];
};

async function fetchReport<T>(path: string, range: SalesRange): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api/manager/reports/${path}?range=${range}`, { credentials: "same-origin" });
  } catch {
    throw new Error("Can't reach the server. Please try again.");
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error ?? "Unable to load this report.");
  return data.report as T;
}

export const fetchInventoryReport = (range: SalesRange) => fetchReport<InventoryReport>("inventory", range);
export const fetchFailedPaymentsReport = (range: SalesRange) => fetchReport<FailedPaymentsReport>("failed-payments", range);

// One product's own price changes and stock movements, newest first.
export type ProductHistory = {
  prices: { changedAt: string; oldPrice: number; newPrice: number; changedBy: string | null }[];
  stock: {
    createdAt: string;
    type: string;
    quantityChanged: number;
    quantityAfterChange: number;
    reason: string | null;
    changedBy: string | null;
  }[];
};

export async function fetchProductHistory(productId: string): Promise<ProductHistory> {
  let response: Response;
  try {
    response = await fetch(`/api/manager/inventory/${encodeURIComponent(productId)}/history`, { credentials: "same-origin" });
  } catch {
    throw new Error("Can't reach the server. Please try again.");
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error ?? "Unable to load this product's history.");
  return data.history as ProductHistory;
}

// One order on the manager's Orders page, with who placed it.
export type ManagerOrder = {
  orderId: string;
  createdAt: string;
  orderStatus: string;
  paymentStatus: string;
  subtotal: number;
  deliveryFee: number;
  grandTotal: number;
  totalWeight: number;
  customerId: string;
  customerName: string;
  customerEmail: string | null;
  items: { orderItemId: string; productId: string; productName: string; quantity: number; priceAtPurchase: number }[];
};

export async function fetchManagerOrders(): Promise<ManagerOrder[]> {
  let response: Response;
  try {
    response = await fetch("/api/manager/orders", { credentials: "same-origin" });
  } catch {
    throw new Error("Can't reach the server. Please try again.");
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error ?? "Unable to load orders.");
  return data.orders as ManagerOrder[];
}

export type OrderGroup = "pending" | "out_for_delivery" | "completed" | "cancelled" | "refunded";

// Which status filter an order falls under. A refund also cancels the order, so it
// counts as refunded rather than cancelled.
export function orderGroup(order: Pick<ManagerOrder, "orderStatus" | "paymentStatus">): OrderGroup {
  if (order.paymentStatus === "refunded") return "refunded";
  if (order.orderStatus === "cancelled") return "cancelled";
  if (order.orderStatus === "completed" || order.orderStatus === "delivered") return "completed";
  if (order.orderStatus === "out_for_delivery") return "out_for_delivery";
  return "pending";
}

// Matches the search box against the customer, the order number, and the items bought.
export function orderMatchesSearch(order: ManagerOrder, search: string) {
  const term = search.trim().toLowerCase();
  if (!term) return true;
  return [
    order.customerName,
    order.customerEmail ?? "",
    order.orderId,
    ...order.items.map((item) => item.productName),
  ].some((value) => value.toLowerCase().includes(term.replace(/^#/, "")));
}
