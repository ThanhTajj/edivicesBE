const test = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const { once } = require('node:events')
const express = require('express')
const jwt = require('jsonwebtoken')

process.env.ACCESS_TOKEN = 'order-details-test-secret'

const Order = require('../src/models/OrderProduct')
const User = require('../src/models/UserModel')
const orderRouter = require('../src/routes/OrderRouter')

const ORDER_ID = '507f1f77bcf86cd799439011'
const MISSING_ORDER_ID = '507f1f77bcf86cd799439099'
const OWNER_ID = '507f1f77bcf86cd799439012'
const OTHER_USER_ID = '507f1f77bcf86cd799439013'
const ADMIN_ID = '507f1f77bcf86cd799439014'

const originalFindById = Order.findById
const originalUserFindById = User.findById
let order

const createToken = (payload, options) => jwt.sign(payload, process.env.ACCESS_TOKEN, options)

const startServer = async () => {
    const app = express()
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

const sendOrderDetails = (server, { orderId = ORDER_ID, token }) => new Promise((resolve, reject) => {
    const request = http.request({
        hostname: '127.0.0.1',
        port: server.address().port,
        path: `/api/order/get-details-order/${orderId}`,
        method: 'GET',
        headers: {
            connection: 'close',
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
    request.end()
})

test.beforeEach(() => {
    User.findById = async (id) => ({
        _id: id,
        isAdmin: String(id) === ADMIN_ID
    })
    order = {
        _id: ORDER_ID,
        user: OWNER_ID,
        shippingAddress: {
            fullName: 'Order Owner',
            address: '1 Example Street',
            city: 'Test City',
            phone: '5550100'
        },
        orderItems: [{ name: 'Test Product', amount: 1 }],
        totalPrice: 100
    }
    Order.findById = async (id) => (id === ORDER_ID ? order : null)
})

test.after(() => {
    Order.findById = originalFindById
    User.findById = originalUserFindById
})

test('requires a token and rejects invalid or expired tokens with 401', async () => {
    await withServer(async (server) => {
        const missing = await sendOrderDetails(server, {})
        const invalid = await sendOrderDetails(server, { token: 'not-a-valid-token' })
        const expired = await sendOrderDetails(server, {
            token: createToken({ id: OWNER_ID }, { expiresIn: -1 })
        })

        assert.equal(missing.statusCode, 401)
        assert.equal(invalid.statusCode, 401)
        assert.equal(expired.statusCode, 401)
        assert.equal(missing.body.data, undefined)
        assert.equal(invalid.body.data, undefined)
        assert.equal(expired.body.data, undefined)
    })
})

test('allows an authenticated owner to retrieve the existing response shape', async () => {
    await withServer(async (server) => {
        const response = await sendOrderDetails(server, {
            token: createToken({ id: OWNER_ID, isAdmin: false })
        })

        assert.equal(response.statusCode, 200)
        assert.equal(response.body.status, 'OK')
        assert.equal(response.body.message, 'SUCESSS')
        assert.equal(response.body.data._id, ORDER_ID)
        assert.equal(response.body.data.shippingAddress.fullName, 'Order Owner')
    })
})

test('does not disclose another user order to an authenticated regular user', async () => {
    await withServer(async (server) => {
        const response = await sendOrderDetails(server, {
            token: createToken({ id: OTHER_USER_ID, isAdmin: false })
        })

        assert.equal(response.statusCode, 404)
        assert.deepEqual(response.body, {
            status: 'ERR',
            message: 'Order not found'
        })
        assert.equal(JSON.stringify(response.body).includes('Order Owner'), false)
        assert.equal(response.body.data, undefined)
    })
})

test('allows an authenticated admin to retrieve another user order', async () => {
    await withServer(async (server) => {
        const response = await sendOrderDetails(server, {
            token: createToken({ id: ADMIN_ID, isAdmin: true })
        })

        assert.equal(response.statusCode, 200)
        assert.equal(response.body.data._id, ORDER_ID)
    })
})

test('returns 404 for a nonexistent order and 400 for an invalid order ID', async () => {
    await withServer(async (server) => {
        const token = createToken({ id: OWNER_ID, isAdmin: false })
        const missing = await sendOrderDetails(server, { orderId: MISSING_ORDER_ID, token })
        const invalid = await sendOrderDetails(server, { orderId: 'not-an-order-id', token })

        assert.equal(missing.statusCode, 404)
        assert.deepEqual(missing.body, { status: 'ERR', message: 'Order not found' })
        assert.equal(invalid.statusCode, 400)
        assert.deepEqual(invalid.body, { status: 'ERR', message: 'Invalid order ID' })
    })
})
