const OrderService = require('../services/OrderService')

const createOrder = async (req, res) => {
    try {
        if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
            return res.status(200).json({
                status: 'ERR',
                message: 'A valid order is required'
            })
        }
        if (!req.user || !req.user.id) {
            return res.status(401).json({
                status: 'ERR',
                message: 'Authenticated user is required'
            })
        }

        const { orderItems, paymentMethod, fullName, address, city, phone } = req.body
        const response = await OrderService.createOrder({
            orderItems,
            paymentMethod,
            fullName,
            address,
            city,
            phone
        }, req.user.id)
        return res.status(200).json(response)
    } catch (e) {
        return res.status(500).json({
            status: 'ERR',
            message: e.message
        })
    }
}

const getAllOrderDetails = async (req, res) => {
    try {
        const userId = req.params.id
        if (!userId) {
            return res.status(200).json({
                status: 'ERR',
                message: 'The userId is required'
            })
        }
        const response = await OrderService.getAllOrderDetails(userId)
        return res.status(200).json(response)
    } catch (e) {
        return res.status(404).json({
            message: e
        })
    }
}

const getDetailsOrder = async (req, res) => {
    try {
        const orderId = req.params.id
        if (!orderId) {
            return res.status(400).json({
                status: 'ERR',
                message: 'The orderId is required'
            })
        }
        const response = await OrderService.getOrderDetails(orderId, {
            userId: req.user?.id,
            isAdmin: req.user?.isAdmin === true
        })
        if (response.status === 'ERR') {
            return res.status(response.message === 'Invalid order ID' ? 400 : 404).json(response)
        }
        return res.status(200).json(response)
    } catch (e) {
        return res.status(500).json({
            status: 'ERR',
            message: e.message
        })
    }
}

const cancelOrderDetails = async (req, res) => {
    try {
        const orderId = req.params.orderId
        if (!orderId) {
            return res.status(400).json({
                status: 'ERR',
                message: 'The orderId is required'
            })
        }
        if (!req.user || !req.user.id) {
            return res.status(401).json({
                status: 'ERR',
                message: 'Authenticated user is required'
            })
        }

        const response = await OrderService.cancelOrderDetails(orderId, {
            userId: req.user.id,
            isAdmin: req.user.isAdmin === true
        })
        return res.status(200).json(response)
    } catch (e) {
        return res.status(500).json({
            status: 'ERR',
            message: e.message
        })
    }
}

const getAllOrder = async (req, res) => {
    try {
        const data = await OrderService.getAllOrder()
        return res.status(200).json(data)
    } catch (e) {
        return res.status(404).json({
            message: e
        })
    }
}

const updateOrderStatus = async (req, res) => {
  try {
    const orderId = req.params.id
    const updates = req.body

    if (!orderId) {
      return res.status(400).json({
        status: 'ERR',
        message: 'The orderId is required'
      })
    }

    if (!updates || typeof updates !== 'object' || Array.isArray(updates)) {
      return res.status(400).json({
        status: 'ERR',
        message: 'A valid status update is required'
      })
    }

    const keys = Object.keys(updates)
    if (!keys.length || keys.some((key) => !['status', 'isPaid'].includes(key))) {
      return res.status(400).json({
        status: 'ERR',
        message: 'Only status and isPaid can be updated'
      })
    }

    if (Object.prototype.hasOwnProperty.call(updates, 'status') && typeof updates.status !== 'string') {
      return res.status(400).json({
        status: 'ERR',
        message: 'A valid order status is required'
      })
    }
    if (Object.prototype.hasOwnProperty.call(updates, 'isPaid') && typeof updates.isPaid !== 'boolean') {
      return res.status(400).json({
        status: 'ERR',
        message: 'isPaid must be a boolean'
      })
    }

    const response = await OrderService.updateOrderStatus(orderId, updates, {
      userId: req.user?.id,
      isAdmin: req.user?.isAdmin === true
    })

    if (response.status === 'ERR') {
      const statusCode = response.message === 'Order not found' ? 404 : 400
      return res.status(statusCode).json(response)
    }

    return res.status(200).json(response)
  } catch (e) {
    return res.status(500).json({
      status: 'ERR',
      message: e.message
    })
  }
}

const refundOrder = async (req, res) => {
  try {
    const orderId = req.params.id

    if (!orderId) {
      return res.status(200).json({
        status: 'ERR',
        message: 'The orderId is required'
      })
    }

    const response = await OrderService.refundOrder(orderId)

    return res.status(200).json(response)

  } catch (e) {
    return res.status(500).json({
      status: 'ERR',
      message: e.message
    })
  }
}

const deleteManyOrder = async (req, res) => {
  try {
    const ids = req.body.ids
    const response = await OrderService.deleteManyOrder(ids)
    return res.status(200).json(response)
  } catch (e) {
    return res.status(500).json({
      status: 'ERR',
      message: e.message
    })
  }
}

module.exports = {
    createOrder,
    getAllOrderDetails,
    getDetailsOrder,
    cancelOrderDetails,
    getAllOrder,
    updateOrderStatus,
    refundOrder,
    deleteManyOrder
}
