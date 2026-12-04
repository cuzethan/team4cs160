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

  return app;
}
