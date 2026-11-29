const express = require("express");
const dashboardController = require("../controllers/dashboard.controller");

const router = express.Router();

router.get("/summary", dashboardController.getSummary);
router.get("/recent-transactions", dashboardController.getRecentTransactions);

module.exports = router;
