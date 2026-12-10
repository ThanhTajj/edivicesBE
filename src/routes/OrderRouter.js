const express = require("express");
const router = express.Router()
const OrderController = require('../controllers/OrderController');
const { authUserMiddleWare, authMiddleWare, authUser } = require("../middleware/authMiddleware");

router.post('/create/:id', authUserMiddleWare, OrderController.createOrder)
router.get('/get-all-order/:id',authUserMiddleWare, OrderController.getAllOrderDetails)
router.get('/get-details-order/:id', authUser, OrderController.getDetailsOrder)
router.delete('/cancel-order/:orderId', authUser, OrderController.cancelOrderDetails)
router.get('/get-all-order',authMiddleWare, OrderController.getAllOrder)
router.put('/update-status/:id', authMiddleWare, OrderController.updateOrderStatus)
router.put('/refund/:id', authMiddleWare, OrderController.refundOrder)
router.post('/delete-many', authMiddleWare, OrderController.deleteManyOrder)

module.exports = router