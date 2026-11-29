const express = require("express");
const dashboardController = require("../controllers/dashboard.controller");

const router = express.Router();

router.get("/summary", dashboardController.getSummary);
router.get("/recent-transactions", dashboardController.getRecentTransactions);
router.get("/today-udhaar-customers", dashboardController.getTodayUdhaarCustomers);
router.get("/outstanding-customers", dashboardController.getOutstandingCustomers);

module.exports = router;
