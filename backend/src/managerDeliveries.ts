import express from "express";
import { findCurrentUser, handle } from "./auth.js";
import { dispatchPendingOrders } from "./batching.js";
import { PaymentsNotConfiguredError, type PaymentIntentCreator } from "./payments.js";
import type { AuthStore, DeliveryStore, SettingsStore } from "./store.js";

export type ManagerDeliveriesOptions = {
  store: AuthStore;
  deliveryStore: DeliveryStore;
  settingsStore: SettingsStore;
  /** Used to give a refunded order's money back to the customer's card. */
  payments?: PaymentIntentCreator;
};

// Card payments are saved with their Stripe PaymentIntent id. Other references (such as the demo
// data's "demo_…" payments) were never charged through Stripe, so there is no card to refund.
function isStripePayment(reference: string | null): reference is string {
  return typeof reference === "string" && reference.startsWith("pi_");
}

export function createManagerDeliveriesRouter({ store, deliveryStore, settingsStore, payments }: ManagerDeliveriesOptions) {
  const router = express.Router();

  router.get("/", handle(async (req, res) => {
    const user = await findCurrentUser(store, req);
    if (!user) return res.status(401).json({ error: "Not logged in." });
    if (user.role !== "admin") return res.status(403).json({ error: "Manager access is required." });

    res.json({ deliveries: await deliveryStore.listDeliveries() });
  }));

  router.get("/robots", handle(async (req, res) => {
    const user = await findCurrentUser(store, req);
    if (!user) return res.status(401).json({ error: "Not logged in." });
    if (user.role !== "admin") return res.status(403).json({ error: "Manager access is required." });
    if (!deliveryStore.listRobots) return res.status(501).json({ error: "Robot data is not available." });
    res.json({ robots: await deliveryStore.listRobots() });
  }));

  router.post("/robots", handle(async (req, res) => {
    const user = await findCurrentUser(store, req);
    if (!user) return res.status(401).json({ error: "Not logged in." });
    if (user.role !== "admin") return res.status(403).json({ error: "Manager access is required." });
    if (!deliveryStore.createRobot) return res.status(501).json({ error: "Robot registration is not available." });
    const robotId = typeof req.body?.robotId === "string" ? req.body.robotId.trim() : undefined;
    const robotName = typeof req.body?.robotName === "string" ? req.body.robotName.trim() : undefined;
    if (robotId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(robotId)) {
      return res.status(400).json({ error: "Robot ID must be a valid UUID." });
    }
    if (robotName !== undefined && (robotName.length < 1 || robotName.length > 100)) {
      return res.status(400).json({ error: "Robot name must be between 1 and 100 characters." });
    }
    try {
      res.status(201).json({ robot: await deliveryStore.createRobot({ robotId, robotName }) });
    } catch (error) {
      const databaseError = error as { code?: string };
      if (databaseError.code === "23505") {
        if (robotName) return res.status(409).json({ error: `A robot named "${robotName}" already exists.` });
        if (robotId) return res.status(409).json({ error: "A robot with that ID already exists." });
      }
      throw error;
    }
  }));

  router.post("/robots/:robotId/retire", handle(async (req, res) => {
    const user = await findCurrentUser(store, req);
    if (!user) return res.status(401).json({ error: "Not logged in." });
    if (user.role !== "admin") return res.status(403).json({ error: "Manager access is required." });
    if (!deliveryStore.retireRobot) return res.status(501).json({ error: "Robot retirement is not available." });
    const result = await deliveryStore.retireRobot(req.params.robotId);
    if (result === "not-found") return res.status(404).json({ error: "Robot not found." });
    if (result === "invalid-state") return res.status(409).json({ error: "Only an idle robot can be retired or it is already disabled." });
    res.json({ robotId: req.params.robotId, status: "disabled" });
  }));

  router.post("/robots/:robotId/restore", handle(async (req, res) => {
    const user = await findCurrentUser(store, req);
    if (!user) return res.status(401).json({ error: "Not logged in." });
    if (user.role !== "admin") return res.status(403).json({ error: "Manager access is required." });
    if (!deliveryStore.restoreRobot) return res.status(501).json({ error: "Robot restoration is not available." });
    const result = await deliveryStore.restoreRobot(req.params.robotId);
    if (result === "not-found") return res.status(404).json({ error: "Robot not found." });
    if (result === "invalid-state") return res.status(409).json({ error: "Only a disabled robot can be restored." });
    res.json({ robotId: req.params.robotId, status: "available" });
  }));

  router.delete("/robots/:robotId", handle(async (req, res) => {
    const user = await findCurrentUser(store, req);
    if (!user) return res.status(401).json({ error: "Not logged in." });
    if (user.role !== "admin") return res.status(403).json({ error: "Manager access is required." });
    if (!deliveryStore.deleteRobot) return res.status(501).json({ error: "Robot deletion is not available." });
    const result = await deliveryStore.deleteRobot(req.params.robotId);
    if (result === "not-found") return res.status(404).json({ error: "Robot not found." });
    if (result === "invalid-state") return res.status(409).json({ error: "This robot has delivery history and cannot be deleted. Retire it instead." });
    res.json({ robotId: req.params.robotId, status: "deleted" });
  }));

  router.get("/runs", handle(async (req, res) => {
    const user = await findCurrentUser(store, req);
    if (!user) return res.status(401).json({ error: "Not logged in." });
    if (user.role !== "admin") return res.status(403).json({ error: "Manager access is required." });
    if (!deliveryStore.listRuns) return res.status(501).json({ error: "Delivery run data is not available." });
    res.json({ runs: await deliveryStore.listRuns() });
  }));

  router.post("/runs/:runId/cancel", handle(async (req, res) => {
    const user = await findCurrentUser(store, req);
    if (!user) return res.status(401).json({ error: "Not logged in." });
    if (user.role !== "admin") return res.status(403).json({ error: "Manager access is required." });
    if (!deliveryStore.cancelDeliveryRun) return res.status(501).json({ error: "Stopping delivery runs is not available." });
    const result = await deliveryStore.cancelDeliveryRun(req.params.runId);
    if (result === "not-found") return res.status(404).json({ error: "Delivery run not found." });
    if (result === "not-active") return res.status(409).json({ error: "This delivery run is no longer active." });
    res.json({ runId: req.params.runId, status: "cancelled" });
  }));

  router.post("/robots/:robotId/recall", handle(async (req, res) => {
    const user = await findCurrentUser(store, req);
    if (!user) return res.status(401).json({ error: "Not logged in." });
    if (user.role !== "admin") return res.status(403).json({ error: "Manager access is required." });
    if (!deliveryStore.recallRobot) return res.status(501).json({ error: "Robot recall is not available." });

    const result = await deliveryStore.recallRobot(req.params.robotId);
    if (result.status === "not-found") return res.status(404).json({ error: "Robot not found." });
    if (result.status === "already-at-base") return res.status(409).json({ error: "This robot is already at the configured home base." });
    res.json({
      robotId: req.params.robotId,
      status: result.status,
      returnRunId: result.returnRunId,
      cancelledRunId: result.cancelledRunId,
    });
  }));

  router.post("/dispatch", handle(async (req, res) => {
    const user = await findCurrentUser(store, req);
    if (!user) return res.status(401).json({ error: "Not logged in." });
    if (user.role !== "admin") return res.status(403).json({ error: "Manager access is required." });
    const orderId = typeof req.body?.orderId === "string" ? req.body.orderId : undefined;
    if (orderId !== undefined) {
      const queued = await deliveryStore.listUnassignedPaidOrders?.();
      if (!queued?.some((order) => order.orderId === orderId)) {
        return res.status(404).json({ error: "This order isn't waiting for dispatch." });
      }
    }
    const [settings, robotBase] = await Promise.all([settingsStore.get(), settingsStore.getRobotBase()]);
    const result = await dispatchPendingOrders(deliveryStore, {
      photonUrl: process.env.PHOTON_URL,
      deliveryRadiusMiles: settings.deliveryRadiusMiles,
      robotBase,
      orderIds: orderId === undefined ? undefined : [orderId],
    });
    res.json(result);
  }));

  router.post("/:orderId/refund", handle(async (req, res) => {
    const user = await findCurrentUser(store, req);
    if (!user) return res.status(401).json({ error: "Not logged in." });
    if (user.role !== "admin") return res.status(403).json({ error: "Manager access is required." });
    if (!deliveryStore.refundOrder) return res.status(501).json({ error: "Order refunds are not available." });

    let result;
    try {
      result = await deliveryStore.refundOrder(user.userId, req.params.orderId, async (reference) => {
        if (!isStripePayment(reference)) return;
        if (!payments?.refund) throw new PaymentsNotConfiguredError("STRIPE_SECRET_KEY is not set.");
        await payments.refund(reference, "manager-refund");
      });
    } catch (error) {
      if (error instanceof PaymentsNotConfiguredError) {
        return res.status(503).json({
          error: "Card refunds are not configured, so the order was not refunded. Add the Stripe keys and try again.",
        });
      }
      const detail = error instanceof Error && error.message ? ` ${error.message}` : "";
      return res.status(502).json({
        error: `Stripe could not refund this payment, so the order was not changed.${detail}`,
      });
    }
    if (result === "not-found") return res.status(404).json({ error: "Order not found." });
    if (result === "already-refunded") {
      return res.status(409).json({ error: "This order was already refunded." });
    }
    if (result === "already-completed") {
      return res.status(409).json({ error: "Completed orders cannot be refunded." });
    }
    if (result === "already-dispatched") {
      return res.status(409).json({
        error: "This order is on a robot run. Cancel the delivery run first, then refund.",
      });
    }
    res.json({ orderId: req.params.orderId, paymentStatus: "refunded", orderStatus: "cancelled" });
  }));

  return router;
}
