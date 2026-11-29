const express = require("express");
const customerController = require("../controllers/customer.controller");

const router = express.Router();

router.post("/", customerController.createCustomer);
router.get("/", customerController.getCustomers);
router.get("/:id", customerController.getCustomerById);
router.get("/:id/balance", customerController.getCustomerBalance);
router.get("/:id/ledger", customerController.getCustomerLedger);

module.exports = router;
