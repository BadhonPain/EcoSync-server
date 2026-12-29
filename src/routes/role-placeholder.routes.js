import { Router } from "express";
import { requireAuth, requireRole } from "../middleware/auth.js";

/**
 * Temporary role-scoped endpoints used to verify JWT RBAC end-to-end.
 * Each router is replaced by the real feature API in later milestones.
 */
function createRoleRouter(role) {
  const router = Router();
  router.use(requireAuth, requireRole(role));
  router.get("/overview", (req, res) => {
    res.json({
      success: true,
      data: {
        role,
        message: `${role.charAt(0).toUpperCase() + role.slice(1)} API access verified`,
        user: {
          id: req.user.id,
          name: req.user.name,
          email: req.user.email,
        },
      },
    });
  });
  return router;
}

export const customerRouter = createRoleRouter("customer");
export const operatorRouter = createRoleRouter("operator");
export const adminRouter = createRoleRouter("admin");
