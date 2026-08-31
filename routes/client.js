/**
 * routes/client.js
 * -----------------------------------------------------------------------------
 * Route công khai cho KHÁCH: trang xem + API thông tin/xác thực.
 */
'use strict';

const express = require('express');
const path = require('path');
const router = express.Router();

const { authLimiter } = require('../middleware/security');
const clientC = require('../controllers/clientController');
const xvc = require('../services/xvc-proxy');

const h = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// Trang viewer (View Control) GIỮ slug trên URL để dễ quản lý: /view/:slug/xscreen
// Đặt trước /view/:slug để không bị nuốt. Thiết bị lấy từ phiên (cookie), khớp slug.
router.get(['/view/:slug/xscreen', '/view/:slug/xscreen/'], h(xvc.viewerPage));

// Trang HTML cho khách: /view/:slug  (JS trong trang sẽ gọi API bên dưới)
router.get('/view/:slug', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'view', 'index.html'));
});

// API khách
router.get('/api/view/:slug/info', h(clientC.info));
router.post('/api/view/:slug/auth', authLimiter, h(clientC.auth));
router.post('/api/view/:slug/logout', h(clientC.logout));

module.exports = router;
