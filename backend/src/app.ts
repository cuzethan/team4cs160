import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import { createAuthRouter, type AuthOptions } from "./auth.js";
import { createCartRouter } from "./cart.js";
import { createOrderRouter } from "./orders.js";
import { PaymentsNotConfiguredError, type PaymentIntentCreator } from "./payments.js";
import { createProductRouter } from "./products.js";
import { createManagerInventoryRouter } from "./managerInventory.js";
import { createManagerDeliveriesRouter } from "./managerDeliveries.js";
import { createNotificationsRouter } from "./notifications.js";
import { createReportsRouter, emptyReportsStore, type ReportsStore } from "./reports.js";
import { createSalesRouter } from "./sales.js";
import { createManagerOrdersRouter } from "./managerOrders.js";
import { DEFAULT_DELIVERY_SETTINGS, type CartStore, type DeliverySettings, type OrderStore, type ProductStore, type SalesStore, type SettingsStore } from "./store.js";
import { createSettingsRouter } from "./settings.js";
import type { DeliveryStore } from "./store.js";
import type { AddressSuggestion, GeocodedLocation } from "./geocoder.js";

export type AppOptions = AuthOptions & {
  cartStore: CartStore;
  orderStore: OrderStore;
  productStore: ProductStore;
  salesStore: SalesStore;
  reportsStore?: ReportsStore;
  settingsStore?: SettingsStore;
  deliveryStore: DeliveryStore;
  payments?: PaymentIntentCreator;
  geocodeDeliveryAddress?: (address: { street: string; city: string; state: string; zipCode: string }) => Promise<GeocodedLocation | null>;
  suggestAddresses?: (query: string) => Promise<AddressSuggestion[]>;
  checkDatabase: () => Promise<void>;
};

export function createApp({ checkDatabase, cartStore, orderStore, productStore, salesStore, reportsStore = emptyReportsStore, settingsStore, deliveryStore, payments, geocodeDeliveryAddress, suggestAddresses, ...authOptions }: AppOptions) {
  const app = express();

  app.use(cors({ origin: authOptions.appUrl, credentials: true }));
  app.use(express.json());
  app.use(cookieParser());

  app.get("/health", async (_req, res) => {
    try {
      await checkDatabase();
      res.json({ status: "ok", database: "connected" });
    } catch {
      res.status(503).json({ status: "degraded", database: "unavailable" });
    }
  });

  const settings = settingsStore ?? {
    async get(): Promise<DeliverySettings> { return DEFAULT_DELIVERY_SETTINGS; },
    async update(value: DeliverySettings) { return value; },
    async getRobotBase() { return { latitude: 37.3382, longitude: -121.8863 }; },
    async updateRobotBase(value: { latitude: number; longitude: number }) { return value; },
  };
  app.use("/api/auth", createAuthRouter({ ...authOptions, orderStore }));
  app.use("/api/settings", createSettingsRouter(authOptions.store, settings));
  app.use("/api/products", createProductRouter(productStore));
  app.use("/api/cart", createCartRouter({ store: authOptions.store, cartStore }));
  const paymentIntents = payments ?? {
    async create() {
      throw new PaymentsNotConfiguredError("STRIPE_SECRET_KEY is not set.");
    },
    async retrieveSucceeded() {
      throw new PaymentsNotConfiguredError("STRIPE_SECRET_KEY is not set.");
    },
    async retrieveFailure() {
      throw new PaymentsNotConfiguredError("STRIPE_SECRET_KEY is not set.");
    },
  };
  app.use("/api/orders", createOrderRouter({ store: authOptions.store, orderStore, deliveryStore, settingsStore: settings, payments: paymentIntents, reportsStore, geocode: geocodeDeliveryAddress, suggest: suggestAddresses }));
  app.use("/api/notifications", createNotificationsRouter(authOptions.store, deliveryStore));
  app.use("/api/manager/orders", createManagerOrdersRouter({ store: authOptions.store, orderStore }));
  app.use("/api/manager/sales", createSalesRouter({ store: authOptions.store, salesStore }));
  app.use("/api/manager/reports", createReportsRouter({ store: authOptions.store, reportsStore }));
  app.use("/api/manager/inventory", createManagerInventoryRouter({ store: authOptions.store, productStore }));
  app.use("/api/manager/deliveries", createManagerDeliveriesRouter({ store: authOptions.store, deliveryStore, settingsStore: settings, payments: paymentIntents }));

  // Unknown API paths answer in JSON like the rest of the API, not with Express's HTML page.
  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "Not found." });
  });

  // Errors that escape a route, such as a request body that isn't valid JSON. Express's default
  // handler would send an HTML page with the stack trace and server file paths, so answer with a
  // short JSON message instead and keep the details in the server log.
  app.use((error: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (res.headersSent) return next(error);
    const status = typeof error === "object" && error !== null && "status" in error && typeof error.status === "number"
      ? error.status
      : 500;
    const type = typeof error === "object" && error !== null && "type" in error ? error.type : undefined;
    if (type === "entity.parse.failed") {
      return res.status(400).json({ error: "The request body is not valid JSON." });
    }
    if (type === "entity.too.large") {
      return res.status(413).json({ error: "The request is too large." });
    }
    if (status >= 400 && status < 500) {
      return res.status(status).json({ error: "The request could not be read." });
    }
    console.error(error);
    res.status(500).json({ error: "Something went wrong. Please try again." });
  });

  return app;
}
