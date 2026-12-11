const test = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const { once } = require('node:events')
const express = require('express')
const jwt = require('jsonwebtoken')

process.env.ACCESS_TOKEN = 'order-cancellation-test-secret'

const Order = require('../src/models/OrderProduct')
const Product = require('../src/models/ProductModel')
const User = require('../src/models/UserModel')
const OrderService = require('../src/services/OrderService')
const orderRouter = require('../src/routes/OrderRouter')

const ORDER_ID = '507f1f77bcf86cd799439011'
const OWNER_ID = '507f1f77bcf86cd799439012'
const OTHER_USER_ID = '507f1f77bcf86cd799439013'
const ADMIN_ID = '507f1f77bcf86cd799439014'
const PRODUCT_ID = '507f1f77bcf86cd799439015'
const FORGED_PRODUCT_ID = '507f1f77bcf86cd799439016'

const originalFindById = Order.findById
const originalFindOneAndUpdate = Order.findOneAndUpdate
const originalStartSession = Order.startSession
const originalProductFindOneAndUpdate = Product.findOneAndUpdate
const originalFindByIdAndUpdate = Product.findByIdAndUpdate
const originalUserFindById = User.findById

let order
let inventory
let failAfterInventoryUpdate

const createOrder = (overrides = {}) => ({
    _id: ORDER_ID,
    user: OWNER_ID,
    status: 'PENDING',
    isPaid: false,
    paymentMethod: 'later_money',
    inventoryReserved: true,
    orderItems: [{ product: PRODUCT_ID, amount: 3 }],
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

const sendCancellation = (server, { orderId = ORDER_ID, token, body }) => new Promise((resolve, reject) => {
    const requestBody = body === undefined ? undefined : JSON.stringify(body)
    const request = http.request({
        hostname: '127.0.0.1',
        port: server.address().port,
        path: `/api/order/cancel-order/${orderId}`,
        method: 'DELETE',
        headers: {
            connection: 'close',
            ...(requestBody ? {
                'content-type': 'application/json',
                'content-length': Buffer.byteLength(requestBody)
            } : {}),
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

const sendAdminStatusUpdate = (server, { orderId = ORDER_ID, token, body }) => new Promise((resolve, reject) => {
    const requestBody = JSON.stringify(body)
    const request = http.request({
        hostname: '127.0.0.1',
        port: server.address().port,
        path: `/api/order/update-status/${orderId}`,
        method: 'PUT',
        headers: {
            connection: 'close',
            'content-type': 'application/json',
            'content-length': Buffer.byteLength(requestBody),
            token: `Bearer ${token}`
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
    request.write(requestBody)
    request.end()
})

test.beforeEach(() => {
    User.findById = async (id) => ({
        _id: id,
        isAdmin: [ADMIN_ID, 'admin-id'].includes(String(id))
    })
    order = createOrder()
    inventory = {
        [PRODUCT_ID]: { countInStock: 7, selled: 3 },
        [FORGED_PRODUCT_ID]: { countInStock: 4, selled: 6 }
    }
    failAfterInventoryUpdate = false

    Order.findById = (id) => ({
        session: async () => (order && order._id === id ? order : null)
    })
    Order.findOneAndUpdate = async (filter, update) => {
        const statusMatches = filter.status && filter.status.$in
            ? filter.status.$in.includes(order?.status)
            : filter.status === order?.status
        const paymentMatches = !filter.isPaid
            || (filter.isPaid.$ne === true ? order?.isPaid !== true : filter.isPaid === order?.isPaid)
        if (!order || order._id !== filter._id || !statusMatches || !paymentMatches) {
            return null
        }
        Object.assign(order, update.$set)
        return order
    }
    Product.findOneAndUpdate = async (filter, update) => {
        const product = inventory[String(filter._id)]
        if (!product || (filter.countInStock
            && product.countInStock < filter.countInStock.$gte)) {
            return null
        }
        product.countInStock += update.$inc.countInStock || 0
        product.selled += update.$inc.selled || 0
        if (failAfterInventoryUpdate) {
            throw new Error('Inventory update failed')
        }
        return product
    }
    Order.startSession = async () => ({
        withTransaction: async (callback) => {
            const priorOrder = order && { ...order }
            const priorInventory = JSON.parse(JSON.stringify(inventory))
            try {
                await callback()
            } catch (error) {
                order = priorOrder
                inventory = priorInventory
                throw error
            }
        },
        endSession: async () => {}
    })
    Product.findByIdAndUpdate = async (productId, update) => {
        const product = inventory[String(productId)]
        if (product) {
            product.countInStock += update.$inc.countInStock
            product.selled += update.$inc.selled
        }
        if (failAfterInventoryUpdate) {
            throw new Error('Inventory update failed')
        }
        return product
    }
})

test.afterEach(() => {
    User.findById = originalUserFindById
    Order.findById = originalFindById
    Order.findOneAndUpdate = originalFindOneAndUpdate
    Order.startSession = originalStartSession
    Product.findOneAndUpdate = originalProductFindOneAndUpdate
    Product.findByIdAndUpdate = originalFindByIdAndUpdate
})

test('owner can cancel PENDING and CONFIRMED orders', async () => {
    for (const status of ['PENDING', 'CONFIRMED']) {
        order.status = status
        const response = await OrderService.cancelOrderDetails(ORDER_ID, { userId: OWNER_ID })

        assert.equal(response.status, 'OK')
        assert.equal(order.status, 'CANCELLED')
        assert.ok(order.cancelAt)
    }
})

test('customer cannot cancel another user order or learn its details', async () => withServer(async (server) => {
    const response = await sendCancellation(server, {
        token: createToken({ id: OTHER_USER_ID, isAdmin: false })
    })

    assert.equal(response.statusCode, 200)
    assert.equal(response.body.status, 'ERR')
    assert.equal(response.body.message, 'Đơn hàng không tồn tại hoặc không có quyền truy cập')
    assert.equal(response.body.data, undefined)
    assert.equal(order.status, 'PENDING')
    assert.deepEqual(inventory[PRODUCT_ID], { countInStock: 7, selled: 3 })
}))

test('user ID forged in the body does not change the authenticated owner', async () => withServer(async (server) => {
    const response = await sendCancellation(server, {
        token: createToken({ id: OTHER_USER_ID, isAdmin: false }),
        body: { userId: OWNER_ID }
    })

    assert.equal(response.body.status, 'ERR')
    assert.equal(order.status, 'PENDING')
    assert.deepEqual(inventory[PRODUCT_ID], { countInStock: 7, selled: 3 })
}))

test('admin can cancel another user order', async () => withServer(async (server) => {
    const response = await sendCancellation(server, {
        token: createToken({ id: ADMIN_ID, isAdmin: true })
    })

    assert.equal(response.body.status, 'OK')
    assert.equal(order.status, 'CANCELLED')
}))

test('admin status update cancellation uses the shared cancellation flow', async () => withServer(async (server) => {
    order.isPaid = true
    const response = await sendAdminStatusUpdate(server, {
        token: createToken({ id: ADMIN_ID, isAdmin: true }),
        body: { status: 'CANCELLED' }
    })

    assert.equal(response.body.status, 'OK')
    assert.equal(order.status, 'CANCELLED')
    assert.deepEqual(inventory[PRODUCT_ID], { countInStock: 10, selled: 0 })
}))

test('admin cancellation releases an unpaid order reservation', async () => {
    const response = await OrderService.updateOrderStatus(
        ORDER_ID,
        { status: 'CANCELLED' },
        { userId: ADMIN_ID, isAdmin: true }
    )

    assert.equal(response.status, 'OK')
    assert.equal(order.status, 'CANCELLED')
    assert.deepEqual(inventory[PRODUCT_ID], { countInStock: 10, selled: 3 })
})

test('admin cannot cancel a previously cancelled order twice', async () => {
    order.isPaid = true

    const first = await OrderService.updateOrderStatus(
        ORDER_ID,
        { status: 'CANCELLED' },
        { userId: ADMIN_ID, isAdmin: true }
    )
    const second = await OrderService.updateOrderStatus(
        ORDER_ID,
        { status: 'CANCELLED' },
        { userId: ADMIN_ID, isAdmin: true }
    )

    assert.equal(first.status, 'OK')
    assert.equal(second.status, 'ERR')
    assert.equal(order.status, 'CANCELLED')
    assert.deepEqual(inventory[PRODUCT_ID], { countInStock: 10, selled: 0 })
})

test('missing and invalid tokens are rejected before accessing the order', async () => withServer(async (server) => {
    const missing = await sendCancellation(server, {})
    const invalid = await sendCancellation(server, { token: 'not-a-valid-token' })

    assert.equal(missing.statusCode, 401)
    assert.notEqual(invalid.statusCode, 200)
    assert.equal(order.status, 'PENDING')
}))

test('orders in SHIPPING, DELIVERED, or CANCELLED cannot be cancelled', async () => {
    for (const status of ['SHIPPING', 'DELIVERED', 'CANCELLED']) {
        order = createOrder({ status, isPaid: true })
        const response = await OrderService.cancelOrderDetails(ORDER_ID, { userId: OWNER_ID })

        assert.equal(response.status, 'ERR')
        assert.equal(order.status, status)
        assert.deepEqual(inventory[PRODUCT_ID], { countInStock: 7, selled: 3 })
    }
})

test('missing orders return a generic not-found response', async () => {
    order = null
    const response = await OrderService.cancelOrderDetails(ORDER_ID, { userId: OWNER_ID })

    assert.equal(response.status, 'ERR')
    assert.equal(response.message, 'Đơn hàng không tồn tại hoặc không có quyền truy cập')
    assert.deepEqual(inventory[PRODUCT_ID], { countInStock: 7, selled: 3 })
})

test('paid-order inventory restoration uses database items, not the request body', async () => withServer(async (server) => {
    order.isPaid = true
    const response = await sendCancellation(server, {
        token: createToken({ id: OWNER_ID, isAdmin: false }),
        body: {
            orderItems: [{ product: FORGED_PRODUCT_ID, amount: 900 }],
            userId: OTHER_USER_ID
        }
    })

    assert.equal(response.body.status, 'OK')
    assert.equal(order.status, 'CANCELLED')
    assert.deepEqual(inventory[PRODUCT_ID], { countInStock: 10, selled: 0 })
    assert.deepEqual(inventory[FORGED_PRODUCT_ID], { countInStock: 4, selled: 6 })
}))

test('unpaid orders release reserved inventory when cancelled', async () => {
    const response = await OrderService.cancelOrderDetails(ORDER_ID, { userId: OWNER_ID })

    assert.equal(response.status, 'OK')
    assert.equal(order.status, 'CANCELLED')
    assert.deepEqual(inventory[PRODUCT_ID], { countInStock: 10, selled: 3 })
})

test('a repeated cancellation cannot restore inventory twice', async () => {
    order.isPaid = true
    const first = await OrderService.cancelOrderDetails(ORDER_ID, { userId: OWNER_ID })
    const second = await OrderService.cancelOrderDetails(ORDER_ID, { userId: OWNER_ID })

    assert.equal(first.status, 'OK')
    assert.equal(second.status, 'ERR')
    assert.equal(order.status, 'CANCELLED')
    assert.deepEqual(inventory[PRODUCT_ID], { countInStock: 10, selled: 0 })
})

test('concurrent cancellation requests restore inventory only once', async () => {
    order.isPaid = true
    const responses = await Promise.all([
        OrderService.cancelOrderDetails(ORDER_ID, { userId: OWNER_ID }),
        OrderService.cancelOrderDetails(ORDER_ID, { userId: OWNER_ID })
    ])

    assert.equal(responses.filter((response) => response.status === 'OK').length, 1)
    assert.equal(responses.filter((response) => response.status === 'ERR').length, 1)
    assert.equal(order.status, 'CANCELLED')
    assert.deepEqual(inventory[PRODUCT_ID], { countInStock: 10, selled: 0 })
})

test('customer and admin cancellation requests restore inventory once', async () => {
    order.isPaid = true
    const responses = await Promise.all([
        OrderService.cancelOrderDetails(ORDER_ID, { userId: OWNER_ID }),
        OrderService.updateOrderStatus(
            ORDER_ID,
            { status: 'CANCELLED' },
            { userId: ADMIN_ID, isAdmin: true }
        )
    ])

    assert.equal(responses.filter((response) => response.status === 'OK').length, 1)
    assert.equal(responses.filter((response) => response.status === 'ERR').length, 1)
    assert.equal(order.status, 'CANCELLED')
    assert.deepEqual(inventory[PRODUCT_ID], { countInStock: 10, selled: 0 })
})

test('cancellation and status transition cannot overwrite each other', async () => {
    order.status = 'CONFIRMED'
    order.isPaid = true
    const responses = await Promise.all([
        OrderService.cancelOrderDetails(ORDER_ID, { userId: OWNER_ID }),
        OrderService.updateOrderStatus(
            ORDER_ID,
            { status: 'SHIPPING' },
            { userId: ADMIN_ID, isAdmin: true }
        )
    ])

    assert.equal(responses.filter((response) => response.status === 'OK').length, 1)
    if (order.status === 'CANCELLED') {
        assert.deepEqual(inventory[PRODUCT_ID], { countInStock: 10, selled: 0 })
    } else {
        assert.equal(order.status, 'SHIPPING')
        assert.deepEqual(inventory[PRODUCT_ID], { countInStock: 7, selled: 3 })
    }
})

test('cancellation and payment confirmation remain serializable', async () => {
    inventory[PRODUCT_ID] = { countInStock: 7, selled: 0 }
    const responses = await Promise.all([
        OrderService.cancelOrderDetails(ORDER_ID, { userId: OWNER_ID }),
        OrderService.updateOrderStatus(
            ORDER_ID,
            { status: 'CONFIRMED', isPaid: true },
            { userId: ADMIN_ID, isAdmin: true }
        )
    ])

    assert.equal(order.status, 'CANCELLED')
    assert.equal(responses[0].status, 'OK')
    assert.ok(['OK', 'ERR'].includes(responses[1].status))
    assert.equal(order.isPaid, responses[1].status === 'OK')
    assert.deepEqual(inventory[PRODUCT_ID], { countInStock: 10, selled: 0 })
})

test('payment confirmation updates order and inventory in one transaction', async () => {
    inventory[PRODUCT_ID] = { countInStock: 7, selled: 0 }
    const response = await OrderService.updateOrderStatus(
        ORDER_ID,
        { status: 'CONFIRMED', isPaid: true },
        { userId: ADMIN_ID, isAdmin: true }
    )

    assert.equal(response.status, 'OK')
    assert.equal(order.status, 'CONFIRMED')
    assert.equal(order.isPaid, true)
    assert.deepEqual(inventory[PRODUCT_ID], { countInStock: 7, selled: 3 })
})

test('payment confirmation does not decrement an already reserved order again', async () => {
    inventory[PRODUCT_ID] = { countInStock: 0, selled: 0 }
    const response = await OrderService.updateOrderStatus(
        ORDER_ID,
        { status: 'CONFIRMED', isPaid: true },
        { userId: ADMIN_ID, isAdmin: true }
    )

    assert.equal(response.status, 'OK')
    assert.equal(order.status, 'CONFIRMED')
    assert.equal(order.isPaid, true)
    assert.deepEqual(inventory[PRODUCT_ID], { countInStock: 0, selled: 3 })
})

test('inventory failure rolls back the cancellation transaction', async () => {
    order.isPaid = true
    failAfterInventoryUpdate = true

    await assert.rejects(
        OrderService.cancelOrderDetails(ORDER_ID, { userId: OWNER_ID }),
        /Inventory update failed/
    )

    assert.equal(order.status, 'PENDING')
    assert.equal(order.cancelAt, undefined)
    assert.deepEqual(inventory[PRODUCT_ID], { countInStock: 7, selled: 3 })
})

test('payment inventory failure rolls back payment and status updates', async () => {
    inventory[PRODUCT_ID] = { countInStock: 7, selled: 0 }
    failAfterInventoryUpdate = true

    await assert.rejects(
        OrderService.updateOrderStatus(
            ORDER_ID,
            { status: 'CONFIRMED', isPaid: true },
            { userId: ADMIN_ID, isAdmin: true }
        ),
        /Inventory update failed/
    )

    assert.equal(order.status, 'PENDING')
    assert.equal(order.isPaid, false)
    assert.deepEqual(inventory[PRODUCT_ID], { countInStock: 7, selled: 0 })
})
