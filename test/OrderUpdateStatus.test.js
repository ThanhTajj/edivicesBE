const test = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const { once } = require('node:events')
const express = require('express')
const jwt = require('jsonwebtoken')

process.env.ACCESS_TOKEN = 'order-status-test-secret'

const Order = require('../src/models/OrderProduct')
const Product = require('../src/models/ProductModel')
const User = require('../src/models/UserModel')
const OrderService = require('../src/services/OrderService')
const orderRouter = require('../src/routes/OrderRouter')

const originalFindById = Order.findById
const originalOrderCreate = Order.create
const originalStartSession = Order.startSession
const originalFindOneAndUpdate = Order.findOneAndUpdate
const originalProductFindOne = Product.findOne
const originalProductFindById = Product.findById
const originalProductFindOneAndUpdate = Product.findOneAndUpdate
const originalFindByIdAndUpdate = Product.findByIdAndUpdate
const originalUserFindById = User.findById

let order
let createdOrder
let savedOrders
let stockUpdates
let queriedOrders

const createOrder = (overrides = {}) => ({
    _id: '507f1f77bcf86cd799439011',
    user: 'user-id',
    status: 'PENDING',
    isPaid: false,
    paymentMethod: 'later_money',
    inventoryReserved: true,
    refunded: false,
    orderItems: [{ product: 'product-id', amount: 2 }],
    save: async () => {
        savedOrders += 1
    },
    ...overrides
})

const createToken = (payload) => jwt.sign(payload, process.env.ACCESS_TOKEN)

const startServer = async () => {
    const app = express()
    app.use(express.json())
    app.use('/api/order', orderRouter)
    const server = http.createServer(app)
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    return server
}

const withServer = async (callback) => {
    const server = await startServer()
    try {
        await callback(server)
    } finally {
        await new Promise((resolve) => server.close(resolve))
    }
}

const sendRequest = (server, { method = 'PUT', path, body, token }) => new Promise((resolve, reject) => {
    const requestBody = body === undefined ? undefined : JSON.stringify(body)
    const request = http.request({
        hostname: '127.0.0.1',
        port: server.address().port,
        path,
        method,
        headers: {
            connection: 'close',
            ...(requestBody ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(requestBody) } : {}),
            ...(token ? { token: `Bearer ${token}` } : {})
        }
    }, (response) => {
        let responseBody = ''
        response.setEncoding('utf8')
        response.on('data', (chunk) => { responseBody += chunk })
        response.on('end', () => resolve({
            statusCode: response.statusCode,
            body: responseBody ? JSON.parse(responseBody) : null
        }))
    })
    request.on('error', reject)
    if (requestBody) {
        request.write(requestBody)
    }
    request.end()
})

test.beforeEach(() => {
    User.findById = async (id) => ({
        _id: id,
        isAdmin: String(id) === 'admin-id'
    })
    order = createOrder()
    createdOrder = null
    savedOrders = 0
    stockUpdates = []
    queriedOrders = 0
    Product.findOne = async () => ({ _id: 'product-id' })
    Product.findById = async (id) => ({
        _id: id,
        name: 'Product',
        image: 'product.png',
        price: 100,
        discount: 0,
        countInStock: 10
    })
    Order.create = async (data) => {
        createdOrder = Array.isArray(data) ? data[0] : data
        return Array.isArray(data) ? [createdOrder] : createdOrder
    }
    Order.findById = () => {
        const query = Promise.resolve(order)
        query.session = async () => {
            queriedOrders += 1
            return order
        }
        return query
    }
    Order.findOneAndUpdate = async (filter, update) => {
        const statusMatches = filter.status && filter.status.$in
            ? filter.status.$in.includes(order.status)
            : filter.status === order.status
        const paymentMatches = !filter.isPaid
            || (filter.isPaid.$ne === true ? order.isPaid !== true : filter.isPaid === order.isPaid)
        if (!statusMatches || !paymentMatches) {
            return null
        }
        Object.assign(order, update.$set)
        return order
    }
    Order.startSession = async () => ({
        withTransaction: async (callback) => callback(),
        endSession: async () => {}
    })
    Product.findByIdAndUpdate = async (...args) => {
        stockUpdates.push(args)
        return { _id: args[0] }
    }
    Product.findOneAndUpdate = async (...args) => {
        stockUpdates.push(args)
        return { _id: args[0]._id }
    }
})

test.afterEach(() => {
    User.findById = originalUserFindById
    Order.findById = originalFindById
    Order.create = originalOrderCreate
    Order.startSession = originalStartSession
    Order.findOneAndUpdate = originalFindOneAndUpdate
    Product.findOne = originalProductFindOne
    Product.findById = originalProductFindById
    Product.findOneAndUpdate = originalProductFindOneAndUpdate
    Product.findByIdAndUpdate = originalFindByIdAndUpdate
})

test('unauthenticated requests cannot update order status', async () => withServer(async (server) => {
    const response = await sendRequest(server, {
        path: '/api/order/update-status/order-id',
        body: { status: 'CONFIRMED' }
    })

    assert.equal(response.statusCode, 401)
    assert.equal(queriedOrders, 0)
}))

test('regular users cannot update order status', async () => withServer(async (server) => {
    const response = await sendRequest(server, {
        path: '/api/order/update-status/order-id',
        body: { status: 'CONFIRMED' },
        token: createToken({ id: 'user-id', isAdmin: false })
    })

    assert.equal(response.statusCode, 403)
    assert.equal(queriedOrders, 0)
}))

test('admins can make a valid status and payment update', async () => withServer(async (server) => {
    const response = await sendRequest(server, {
        path: '/api/order/update-status/order-id',
        body: { status: 'CONFIRMED', isPaid: true },
        token: createToken({ id: 'admin-id', isAdmin: true })
    })

    assert.equal(response.statusCode, 200)
    assert.equal(response.body.data.status, 'CONFIRMED')
    assert.equal(response.body.data.isPaid, true)
    assert.ok(response.body.data.paidAt)
    assert.equal(savedOrders, 0)
    assert.equal(stockUpdates.length, 1)
}))

test('admins cannot make an invalid status transition', async () => withServer(async (server) => {
    const response = await sendRequest(server, {
        path: '/api/order/update-status/order-id',
        body: { status: 'DELIVERED' },
        token: createToken({ id: 'admin-id', isAdmin: true })
    })

    assert.equal(response.statusCode, 400)
    assert.equal(response.body.status, 'ERR')
    assert.equal(order.status, 'PENDING')
    assert.equal(savedOrders, 0)
    assert.equal(stockUpdates.length, 0)
}))

test('customer cancellation remains available for an eligible order', async () => {
    const response = await OrderService.cancelOrderDetails('507f1f77bcf86cd799439011', {
        userId: 'user-id',
        isAdmin: false
    })

    assert.equal(response.status, 'OK')
    assert.equal(order.status, 'CANCELLED')
    assert.ok(order.cancelAt)
})

test('paid orders cannot be marked unpaid through the status update service', async () => {
    order.isPaid = true

    const response = await OrderService.updateOrderStatus('order-id', { isPaid: false })

    assert.equal(response.status, 'ERR')
    assert.equal(order.isPaid, true)
    assert.equal(savedOrders, 0)
})

test('new orders cannot set their payment status from client input', async () => {
    const response = await OrderService.createOrder({
        orderItems: [{ product: '507f1f77bcf86cd799439011', amount: 1 }],
        paymentMethod: 'later_money',
        itemsPrice: 100,
        shippingPrice: 0,
        totalPrice: 100,
        fullName: 'Customer',
        address: 'Street',
        city: 'Hanoi',
        phone: '0123456789',
        user: 'user-id',
        isPaid: true,
        paidAt: new Date()
    }, '507f191e810c19729de860ea')

    assert.equal(response.status, 'OK')
    assert.equal(createdOrder.paymentMethod, 'later_money')
    assert.equal(createdOrder.isPaid, false)
    assert.equal(createdOrder.paidAt, null)
    assert.equal(createdOrder.inventoryReserved, true)
    assert.equal(stockUpdates.length, 1)
})

test('order owner and pricing are derived from the authenticated user and database products', async () => withServer(async (server) => {
    const userId = '507f191e810c19729de860ea'
    const otherUserId = '507f1f77bcf86cd799439012'
    const productId = '507f1f77bcf86cd799439011'
    Product.findById = async (id) => ({
        _id: id,
        name: 'Database product',
        image: 'database-image.png',
        price: 120000,
        discount: 10,
        countInStock: 5
    })

    const response = await sendRequest(server, {
        method: 'POST',
        path: `/api/order/create/${userId}`,
        token: createToken({ id: userId, isAdmin: false }),
        body: {
            orderItems: [{
                product: productId,
                amount: 2,
                name: 'Forged product',
                image: 'forged-image.png',
                price: 1,
                discount: 99
            }],
            paymentMethod: 'qr',
            itemsPrice: 1,
            shippingPrice: 0,
            totalPrice: 1,
            fullName: 'Customer',
            address: 'Street',
            city: 'Hanoi',
            phone: '0123456789',
            user: otherUserId,
            isPaid: true,
            paidAt: new Date()
        }
    })

    assert.equal(response.statusCode, 200)
    assert.equal(response.body.status, 'OK')
    assert.equal(createdOrder.user, userId)
    assert.deepEqual(createdOrder.orderItems, [{
        product: productId,
        name: 'Database product',
        image: 'database-image.png',
        amount: 2,
        price: 120000,
        discount: 10
    }])
    assert.equal(createdOrder.itemsPrice, 240000)
    assert.equal(createdOrder.shippingPrice, 10000)
    assert.equal(createdOrder.totalPrice, 226000)
    assert.equal(createdOrder.isPaid, false)
    assert.equal(createdOrder.paidAt, null)
}))

test('order creation rejects invalid quantities and insufficient stock', async () => {
    const orderData = {
        orderItems: [{ product: '507f1f77bcf86cd799439011', amount: 0 }],
        paymentMethod: 'later_money',
        fullName: 'Customer',
        address: 'Street',
        city: 'Hanoi',
        phone: '0123456789'
    }
    let response = await OrderService.createOrder(orderData, '507f191e810c19729de860ea')

    assert.equal(response.status, 'ERR')
    assert.equal(createdOrder, null)

    orderData.orderItems[0].amount = 2
    Product.findById = async (id) => ({
        _id: id,
        name: 'Product',
        image: 'product.png',
        price: 100,
        discount: 0,
        countInStock: 1
    })
    response = await OrderService.createOrder(orderData, '507f191e810c19729de860ea')

    assert.equal(response.status, 'ERR')
    assert.match(response.message, /khong du hang/)
    assert.equal(createdOrder, null)
})

test('customer cancellation is rejected after shipping begins', async () => {
    order.status = 'SHIPPING'

    const response = await OrderService.cancelOrderDetails('507f1f77bcf86cd799439011', {
        userId: 'user-id',
        isAdmin: false
    })

    assert.equal(response.status, 'ERR')
    assert.equal(order.status, 'SHIPPING')
    assert.equal(savedOrders, 0)
})

