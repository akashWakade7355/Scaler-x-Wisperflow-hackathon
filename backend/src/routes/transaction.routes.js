const express = require("express");
const transactionController = require("../controllers/transaction.controller");

const router = express.Router();

router.post("/", transactionController.recordTransaction);
router.get("/", transactionController.getTransactions);

module.exports = router;
