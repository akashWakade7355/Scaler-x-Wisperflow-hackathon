const express = require("express");
const voiceController = require("../controllers/voice.controller");

const router = express.Router();

router.post("/parse", voiceController.parseVoice);

module.exports = router;
