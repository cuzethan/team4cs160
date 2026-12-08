import pg from "pg";
import { createApp } from "./app.js";
import { createStripePayments } from "./payments.js";
import { startDeliverySimulator } from "./robotSimulator.js";
import { createPgCartStore, createPgDeliveryStore, createPgOrderStore, createPgProductStore, createPgSalesStore, createPgSettingsStore, createPgStore, createPgStripeCustomerStore, ensureDeliveryTrackingSchema, ensureOrderDeliveryStatusSchema, ensureStripeCustomerSchema, ensureGlobalSettingsSchema, ensureInventoryManagementSchema, ensureLoginLockoutSchema, ensureProductCostSchema } from "./store.js";
import { configureRobotBaseLocation } from "./robotBase.js";
import { createPgReportsStore, ensureFailedPaymentSchema } from "./reports.js";

const port = Number(process.env.PORT ?? 3001);
const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
});

await ensureGlobalSettingsSchema(pool);
const settingsStore = createPgSettingsStore(pool);
configureRobotBaseLocation(await settingsStore.getRobotBase());
await ensureInventoryManagementSchema(pool);
await ensureDeliveryTrackingSchema(pool);
await ensureOrderDeliveryStatusSchema(pool);
await ensureProductCostSchema(pool);
await ensureLoginLockoutSchema(pool);
await ensureFailedPaymentSchema(pool);
await ensureStripeCustomerSchema(pool);
const deliveryStore = createPgDeliveryStore(pool);
const app = createApp({
  store: createPgStore(pool),
  cartStore: createPgCartStore(pool),
  orderStore: createPgOrderStore(pool, settingsStore),
  settingsStore,
  productStore: createPgProductStore(pool),
  salesStore: createPgSalesStore(pool),
  reportsStore: createPgReportsStore(pool),
  deliveryStore,
  payments: createStripePayments(process.env.STRIPE_SECRET_KEY, createPgStripeCustomerStore(pool)),
  appUrl: process.env.APP_URL ?? "http://localhost:5173",
  secureCookies: process.env.NODE_ENV === "production",
  checkDatabase: async () => {
    await pool.query("SELECT 1");
  },
});

app.listen(port, "0.0.0.0", () => {
  console.log(`API listening on ${port}`);
});

startDeliverySimulator(deliveryStore);
