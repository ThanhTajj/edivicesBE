const Order = require("../models/OrderProduct")
const Product = require("../models/ProductModel")

const allowedPaymentMethods = new Set(['later_money', 'qr'])
const isObjectId = (value) => typeof value === 'string' && /^[a-f\d]{24}$/i.test(value)
const isNonEmptyString = (value) => typeof value === 'string' && value.trim().length > 0

class InsufficientStockError extends Error {
    constructor(productId) {
        super(`Insufficient stock or product unavailable: ${productId}`)
        this.name = 'InsufficientStockError'
        this.code = 'INSUFFICIENT_STOCK'
    }
}

const allowedStatusTransitions = {
    PENDING: ['CONFIRMED', 'CANCELLED'],
    CONFIRMED: ['SHIPPING', 'CANCELLED'],
    SHIPPING: ['DELIVERED'],
    DELIVERED: [],
    CANCELLED: []
}

const runOrderTransaction = async (operation) => {
    const session = await Order.startSession()
    let response
    try {
        await session.withTransaction(async () => {
            response = await operation(session)
        })
        if (!response) {
            throw new Error('Order transaction completed without a result')
        }
        return response
    } catch (error) {
        if (error instanceof InsufficientStockError) {
            return {
                status: 'ERR',
                code: error.code,
                message: error.message
            }
        }
        throw error
    } finally {
        await session.endSession()
    }
}

const reserveInventory = async (orderItems, session, recordSale = false) => {
    for (const item of orderItems) {
        const increments = { countInStock: -item.amount }
        if (recordSale) {
            increments.selled = item.amount
        }
        const product = await Product.findOneAndUpdate(
            {
                _id: item.product,
                countInStock: { $gte: item.amount }
            },
            { $inc: increments },
            { new: true, session }
        )
        if (!product) {
            throw new InsufficientStockError(item.product)
        }
    }
}

const releaseInventory = async (order, session) => {
    if (!order.inventoryReserved && !order.isPaid) {
        return
    }
    for (const item of order.orderItems || []) {
        const increments = { countInStock: item.amount }
        if (order.isPaid) {
            increments.selled = -item.amount
        }
        const product = await Product.findOneAndUpdate(
            { _id: item.product },
            { $inc: increments },
            { session }
        )
        if (!product) {
            throw new Error(`Product not found while restoring stock: ${item.product}`)
        }
    }
}

const createOrder = async (newOrder, userId) => {
    if (!isObjectId(userId)) {
        return {
            status: 'ERR',
            message: 'Authenticated user is invalid'
        }
    }

    const { orderItems, paymentMethod, fullName, address, city, phone } = newOrder || {}
    if (!Array.isArray(orderItems) || orderItems.length === 0) {
        return {
            status: 'ERR',
            message: 'At least one order item is required'
        }
    }
    if (!allowedPaymentMethods.has(paymentMethod)) {
        return {
            status: 'ERR',
            message: 'Invalid payment method'
        }
    }
    if (![fullName, address, city, phone].every(isNonEmptyString)) {
        return {
            status: 'ERR',
            message: 'Valid delivery information is required'
        }
    }

    const seenProducts = new Set()
    for (const item of orderItems) {
        if (!item || !isObjectId(item.product) || !Number.isInteger(item.amount) || item.amount <= 0) {
            return {
                status: 'ERR',
                message: 'Each order item must have a valid product and positive integer quantity'
            }
        }
        const productId = item.product.toLowerCase()
        if (seenProducts.has(productId)) {
            return {
                status: 'ERR',
                message: 'Duplicate products are not allowed in an order'
            }
        }
        seenProducts.add(productId)
    }

    const verifiedOrderItems = []
    let itemsPrice = 0
    let discountPrice = 0

    for (const item of orderItems) {
        const product = await Product.findById(item.product)
        if (!product) {
            return {
                status: 'ERR',
                message: `Product not found: ${item.product}`
            }
        }
        if (!Number.isFinite(product.countInStock) || product.countInStock < item.amount) {
            return {
                status: 'ERR',
                message: `San pham voi id: ${item.product} khong du hang`
            }
        }

        const price = product.price
        const discount = product.discount === undefined || product.discount === null
            ? 0
            : product.discount
        if (!Number.isFinite(price) || price < 0
            || !Number.isFinite(discount) || discount < 0 || discount > 100) {
            return {
                status: 'ERR',
                message: `Invalid pricing for product: ${item.product}`
            }
        }

        verifiedOrderItems.push({
            product: product._id,
            name: product.name,
            image: product.image,
            amount: item.amount,
            price,
            discount
        })
        itemsPrice += price * item.amount
        discountPrice += price * item.amount * discount / 100
    }

    const shippingPrice = itemsPrice > 200000 ? 10000 : itemsPrice === 0 ? 0 : 20000
    const totalPrice = itemsPrice - discountPrice + shippingPrice
    return runOrderTransaction(async (session) => {
        await reserveInventory(verifiedOrderItems, session)
        const [createdOrder] = await Order.create([{
            orderItems: verifiedOrderItems,
            shippingAddress: {
                fullName: fullName.trim(),
                address: address.trim(),
                city: city.trim(),
                phone: phone.trim()
            },
            paymentMethod,
            itemsPrice,
            shippingPrice,
            totalPrice,
            user: userId,
            isPaid: false,
            paidAt: null,
            inventoryReserved: true
        }], { session })

        if (!createdOrder) {
            throw new Error('Order could not be created')
        }

        return {
            status: 'OK',
            message: 'success'
        }
    })
}

const getAllOrderDetails = (id) => {
    return new Promise(async (resolve, reject) => {
        try {
            const order = await Order.find({
                user: id
            }).sort({ createdAt: -1, updatedAt: -1 })
            if (!order || order.length === 0) {
                return resolve({
                    status: 'ERR',
                    message: 'No orders found'
                })
            }

            resolve({
                status: 'OK',
                message: 'SUCESSS',
                data: order
            })
        } catch (e) {
            reject(e)
        }
    })
}

const getOrderDetails = async (id, userContext = {}) => {
    if (!isObjectId(id)) {
        return {
            status: 'ERR',
            message: 'Invalid order ID'
        }
    }

    const { userId, isAdmin = false } = userContext || {}
    if (!userId) {
        return {
            status: 'ERR',
            message: 'Order not found'
        }
    }

    const order = await Order.findById(id)
    const isOwner = order && String(order.user?._id || order.user) === String(userId)
    if (!order || (isAdmin !== true && !isOwner)) {
        return {
            status: 'ERR',
            message: 'Order not found'
        }
    }

    return {
        status: 'OK',
        message: 'SUCESSS',
        data: order
    }
}

const cancelOrderDetails = async (orderId, userContext = {}) => {
    const { userId, isAdmin = false } = userContext || {}
    const notFound = {
        status: 'ERR',
        message: 'Đơn hàng không tồn tại hoặc không có quyền truy cập'
    }
    if (!isObjectId(orderId) || !userId) {
        return notFound
    }

    return runOrderTransaction(async (session) => {
        const order = await Order.findById(orderId).session(session)
        if (!order || (!isAdmin && String(order.user) !== String(userId))) {
            return notFound
        }
        if (!['PENDING', 'CONFIRMED'].includes(order.status)) {
            return {
                status: 'ERR',
                message: 'Đơn hàng không thể hủy ở trạng thái hiện tại'
            }
        }
        const inventoryWasReserved = order.inventoryReserved === true
        const orderWasPaid = order.isPaid === true

        const cancelledOrder = await Order.findOneAndUpdate(
            {
                _id: order._id,
                status: { $in: ['PENDING', 'CONFIRMED'] }
            },
            {
                $set: {
                    status: 'CANCELLED',
                    cancelAt: new Date(),
                    inventoryReserved: false
                }
            },
            {
                new: true,
                session,
                runValidators: true
            }
        )
        if (!cancelledOrder) {
            return {
                status: 'ERR',
                message: 'Đơn hàng không thể hủy ở trạng thái hiện tại'
            }
        }

        await releaseInventory({
            orderItems: order.orderItems,
            inventoryReserved: inventoryWasReserved,
            isPaid: orderWasPaid
        }, session)

        return {
            status: 'OK',
            message: 'Hủy đơn thành công',
            data: cancelledOrder
        }
    })
}

const deleteManyOrder = async (orderIds) => {
    if (!Array.isArray(orderIds) || orderIds.some((id) => !isObjectId(id))) {
        return {
            status: 'ERR',
            message: 'A valid list of order IDs is required'
        }
    }

    return runOrderTransaction(async (session) => {
        const ordersToDelete = await Order.find({
            _id: { $in: orderIds }
        }).session(session)

        for (const order of ordersToDelete) {
            if (['PENDING', 'CONFIRMED'].includes(order.status)
                && order.inventoryReserved === true && order.isPaid !== true) {
                await releaseInventory(order, session)
            }
        }

        await Order.deleteMany({ _id: { $in: orderIds } }, { session })
        return {
            status: 'OK',
            message: 'Xóa nhiều đơn hàng thành công'
        }
    })
}

const getAllOrder = () => {
    return new Promise(async (resolve, reject) => {
        try {
            const allOrder = await Order.find().sort({ createdAt: -1, updatedAt: -1 })
            resolve({
                status: 'OK',
                message: 'Success',
                data: allOrder
            })
        } catch (e) {
            reject(e)
        }
    })
}

const updateOrderStatus = async (id, data, userContext = {}) => {
    const validKeys = ['status', 'isPaid']
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
        return {
            status: 'ERR',
            message: 'A valid status update is required'
        }
    }
    const keys = Object.keys(data)
    if (!keys.length || keys.some((key) => !validKeys.includes(key))) {
        return {
            status: 'ERR',
            message: 'Only status and isPaid can be updated'
        }
    }
    if (Object.prototype.hasOwnProperty.call(data, 'status')
        && !Object.prototype.hasOwnProperty.call(allowedStatusTransitions, data.status)) {
        return {
            status: 'ERR',
            message: 'Invalid order status'
        }
    }
    if (Object.prototype.hasOwnProperty.call(data, 'isPaid') && typeof data.isPaid !== 'boolean') {
        return {
            status: 'ERR',
            message: 'isPaid must be a boolean'
        }
    }

    if (data.status === 'CANCELLED') {
        if (keys.length !== 1) {
            return {
                status: 'ERR',
                message: 'Cancellation cannot be combined with other order updates'
            }
        }
        return cancelOrderDetails(id, userContext)
    }

    return runOrderTransaction(async (session) => {
        const order = await Order.findById(id).session(session)
        if (!order) {
            return {
                status: 'ERR',
                message: 'Order not found'
            }
        }

        const currentTransitions = Object.prototype.hasOwnProperty.call(allowedStatusTransitions, order.status)
            ? allowedStatusTransitions[order.status]
            : []
        if (data.status && data.status !== order.status && !currentTransitions.includes(data.status)) {
            return {
                status: 'ERR',
                message: `Cannot change order status from ${order.status} to ${data.status}`
            }
        }

        if (data.isPaid === false && order.isPaid) {
            return {
                status: 'ERR',
                message: 'Use the refund flow to reverse a paid order'
            }
        }
        if (data.isPaid === true && (order.status === 'CANCELLED' || order.refunded)) {
            return {
                status: 'ERR',
                message: 'A cancelled or refunded order cannot be marked as paid'
            }
        }

        if (data.status === 'SHIPPING' && !order.inventoryReserved && !order.isPaid) {
            return {
                status: 'ERR',
                message: 'Order has no active inventory reservation'
            }
        }
        if (data.status === 'CONFIRMED' && order.paymentMethod === 'qr'
            && !order.isPaid && data.isPaid !== true) {
            return {
                status: 'ERR',
                message: 'QR payment must be verified before confirming the order'
            }
        }

        const isBecomingPaid = data.isPaid === true && !order.isPaid
        const inventoryWasReserved = order.inventoryReserved === true
        const updates = {}
        if (data.status && data.status !== order.status) {
            updates.status = data.status
            if (data.status === 'DELIVERED') {
                updates.deliveredAt = new Date()
            }
        }
        if (isBecomingPaid) {
            updates.isPaid = true
            updates.paidAt = new Date()
            updates.inventoryReserved = true
        }
        if (!Object.keys(updates).length) {
            return {
                status: 'OK',
                message: 'SUCCESS',
                data: order
            }
        }

        const filter = {
            _id: order._id,
            status: order.status
        }
        if (isBecomingPaid) {
            filter.isPaid = { $ne: true }
        }
        const updatedOrder = await Order.findOneAndUpdate(
            filter,
            { $set: updates },
            { new: true, session, runValidators: true }
        )
        if (!updatedOrder) {
            return {
                status: 'ERR',
                message: 'Order changed concurrently; retry the update'
            }
        }

        if (isBecomingPaid) {
            if (inventoryWasReserved) {
                for (const item of updatedOrder.orderItems || []) {
                    const product = await Product.findOneAndUpdate(
                        { _id: item.product },
                        { $inc: { selled: item.amount } },
                        { new: true, session }
                    )
                    if (!product) {
                        throw new Error(`Product not found while recording sale: ${item.product}`)
                    }
                }
            } else {
                await reserveInventory(updatedOrder.orderItems || [], session, true)
            }
        }

        return {
            status: 'OK',
            message: 'SUCCESS',
            data: updatedOrder
        }
    })
}

const refundOrder = async (orderId) => {
  try {
    const order = await Order.findById(orderId)
    if (!order) {
      return { status: 'ERR', message: 'Không tìm thấy đơn hàng' }
    }
    if (order.refunded) {
      return { status: 'ERR', message: 'Đơn đã được hoàn tiền' }
    }
    if (!order.isPaid) {
      return { status: 'ERR', message: 'Đơn chưa thanh toán' }
    }
    if (order.status !== 'CANCELLED') {
      return { status: 'ERR', message: 'Chỉ hoàn tiền khi đơn đã hủy' }
    }
    order.refunded = true
    order.refundedAt = new Date()
    order.isPaid = false
    await order.save()
    return {
      status: 'OK',
      message: 'Hoàn tiền thành công',
      data: order
    }
  } catch (e) {
    throw e
  }
}

module.exports = {
    createOrder,
    getAllOrderDetails,
    getOrderDetails,
    cancelOrderDetails,
    deleteManyOrder,
    getAllOrder,
    updateOrderStatus,
    refundOrder
}