const test = require('node:test')
const assert = require('node:assert/strict')

const Order = require('../src/models/OrderProduct')
const Product = require('../src/models/ProductModel')
const OrderService = require('../src/services/OrderService')

const USER_ID = '507f191e810c19729de860ea'
const PRODUCT_A = '507f1f77bcf86cd799439011'
const PRODUCT_B = '507f1f77bcf86cd799439012'
const ORDER_ID = '507f1f77bcf86cd799439099'
const ADMIN = { userId: USER_ID, isAdmin: true }
const CUSTOMER = { userId: USER_ID, isAdmin: false }

const originalOrderStartSession = Order.startSession
const originalOrderFindById = Order.findById
const originalOrderFindOneAndUpdate = Order.findOneAndUpdate
const originalOrderCreate = Order.create
const originalOrderDeleteMany = Order.deleteMany
const originalProductFindById = Product.findById
const originalProductFindOneAndUpdate = Product.findOneAndUpdate

let orders
let products
let transactionTail
let failReservationFor
let nextOrderId

const copy = (value) => JSON.parse(JSON.stringify(value))

const matches = (document, filter) => Object.entries(filter).every(([key, condition]) => {
    if (key === '$or') {
        return condition.some((clause) => matches(document, clause))
    }
    const actual = document[key]
    if (condition && typeof condition === 'object' && !Array.isArray(condition)) {
        if (Object.prototype.hasOwnProperty.call(condition, '$ne')) {
            return actual !== condition.$ne
        }
        if (Object.prototype.hasOwnProperty.call(condition, '$in')) {
            return condition.$in.includes(actual)
        }
        if (Object.prototype.hasOwnProperty.call(condition, '$gte')) {
            return actual >= condition.$gte
        }
    }
    return String(actual) === String(condition)
})

const createOrderInput = (items, paymentMethod = 'later_money') => ({
    orderItems: items,
    paymentMethod,
    fullName: 'Customer',
    address: 'Street',
    city: 'Hanoi',
    phone: '0123456789'
})

test.beforeEach(() => {
    orders = []
    products = {
        [PRODUCT_A]: { _id: PRODUCT_A, name: 'A', image: 'a.png', price: 100, discount: 0, countInStock: 1, selled: 0 },
        [PRODUCT_B]: { _id: PRODUCT_B, name: 'B', image: 'b.png', price: 100, discount: 0, countInStock: 2, selled: 0 }
    }
    transactionTail = Promise.resolve()
    failReservationFor = null
    nextOrderId = 0

    Order.findById = (id) => ({
        session: async () => orders.find((order) => String(order._id) === String(id)) || null
    })
    Order.findOneAndUpdate = async (filter, update) => {
        const order = orders.find((item) => matches(item, filter))
        if (!order) {
            return null
        }
        Object.assign(order, update.$set)
        return order
    }
    Order.find = (filter) => ({
        session: async () => orders.filter((order) => matches(order, filter))
    })
    Order.create = async (documents) => {
        const created = documents.map((document) => {
            const order = {
                status: 'PENDING',
                isPaid: false,
                ...document,
                _id: `${ORDER_ID.slice(0, -2)}${String(++nextOrderId).padStart(2, '0')}`
            }
            orders.push(order)
            return order
        })
        return created
    }
    Order.deleteMany = async (filter) => {
        const oldLength = orders.length
        orders = orders.filter((order) => !matches(order, filter))
        return { deletedCount: oldLength - orders.length }
    }
    Order.startSession = async () => ({
        withTransaction: async (callback) => {
            let release
            const previousTransaction = transactionTail
            transactionTail = new Promise((resolve) => { release = resolve })
            await previousTransaction
            const priorOrders = copy(orders)
            const priorProducts = copy(products)
            try {
                await callback()
            } catch (error) {
                orders = priorOrders
                products = priorProducts
                throw error
            } finally {
                release()
            }
        },
        endSession: async () => {}
    })
    Product.findById = async (id) => products[String(id)] || null
    Product.findOneAndUpdate = async (filter, update) => {
        if (String(filter._id) === failReservationFor) {
            return null
        }
        const product = products[String(filter._id)]
        if (!product || (filter.countInStock && product.countInStock < filter.countInStock.$gte)) {
            return null
        }
        for (const [field, amount] of Object.entries(update.$inc || {})) {
            product[field] = (product[field] || 0) + amount
        }
        return product
    }
})

test.afterEach(() => {
    Order.startSession = originalOrderStartSession
    Order.findById = originalOrderFindById
    Order.findOneAndUpdate = originalOrderFindOneAndUpdate
    Order.create = originalOrderCreate
    Order.deleteMany = originalOrderDeleteMany
    Product.findById = originalProductFindById
    Product.findOneAndUpdate = originalProductFindOneAndUpdate
})

test('concurrent orders cannot reserve the last unit twice', async () => {
    const results = await Promise.all([
        OrderService.createOrder(createOrderInput([{ product: PRODUCT_A, amount: 1 }]), USER_ID),
        OrderService.createOrder(createOrderInput([{ product: PRODUCT_A, amount: 1 }]), USER_ID)
    ])

    assert.equal(results.filter((result) => result.status === 'OK').length, 1)
    assert.equal(results.filter((result) => result.status === 'ERR').length, 1)
    assert.equal(products[PRODUCT_A].countInStock, 0)
    assert.equal(orders.length, 1)
})

test('multi-product order rolls back earlier reservations when a later conditional update fails', async () => {
    failReservationFor = PRODUCT_B
    const result = await OrderService.createOrder(createOrderInput([
        { product: PRODUCT_A, amount: 1 },
        { product: PRODUCT_B, amount: 1 }
    ]), USER_ID)

    assert.equal(result.status, 'ERR')
    assert.equal(products[PRODUCT_A].countInStock, 1)
    assert.equal(products[PRODUCT_B].countInStock, 2)
    assert.equal(orders.length, 0)
})

test('COD orders reserve stock and can proceed to shipping without changing stock again', async () => {
    const result = await OrderService.createOrder(
        createOrderInput([{ product: PRODUCT_A, amount: 1 }], 'later_money'),
        USER_ID
    )
    const order = orders[0]

    assert.equal(result.status, 'OK')
    assert.equal(order.inventoryReserved, true)
    assert.equal(products[PRODUCT_A].countInStock, 0)

    const confirmed = await OrderService.updateOrderStatus(order._id, { status: 'CONFIRMED' }, ADMIN)
    const shipping = await OrderService.updateOrderStatus(order._id, { status: 'SHIPPING' }, ADMIN)

    assert.equal(confirmed.status, 'OK')
    assert.equal(shipping.status, 'OK')
    assert.equal(products[PRODUCT_A].countInStock, 0)
})

test('orders without an active reservation cannot transition to shipping', async () => {
    await OrderService.createOrder(
        createOrderInput([{ product: PRODUCT_A, amount: 1 }], 'later_money'),
        USER_ID
    )
    const order = orders[0]
    order.status = 'CONFIRMED'
    order.inventoryReserved = false

    const result = await OrderService.updateOrderStatus(order._id, { status: 'SHIPPING' }, ADMIN)

    assert.equal(result.status, 'ERR')
    assert.match(result.message, /no active inventory reservation/)
    assert.equal(order.status, 'CONFIRMED')
    assert.equal(products[PRODUCT_A].countInStock, 0)
})

test('unpaid QR orders reserve inventory and remain pending for Admin verification', async () => {
    const result = await OrderService.createOrder(
        createOrderInput([{ product: PRODUCT_A, amount: 1 }], 'qr'),
        USER_ID
    )
    const order = orders[0]

    assert.equal(result.status, 'OK')
    assert.equal(order.inventoryReserved, true)
    assert.equal(order.status, 'PENDING')
    assert.equal(products[PRODUCT_A].countInStock, 0)
})

test('payment confirmation records sale without decrementing a reserved unit and is idempotent', async () => {
    await OrderService.createOrder(
        createOrderInput([{ product: PRODUCT_A, amount: 1 }], 'qr'),
        USER_ID
    )
    const order = orders[0]
    const results = await Promise.all([
        OrderService.updateOrderStatus(order._id, { isPaid: true }, ADMIN),
        OrderService.updateOrderStatus(order._id, { isPaid: true }, ADMIN)
    ])

    assert.equal(results.every((result) => result.status === 'OK'), true)
    assert.equal(products[PRODUCT_A].countInStock, 0)
    assert.equal(products[PRODUCT_A].selled, 1)
})

test('concurrent cancellation releases a reservation exactly once', async () => {
    await OrderService.createOrder(
        createOrderInput([{ product: PRODUCT_A, amount: 1 }], 'later_money'),
        USER_ID
    )
    const order = orders[0]
    const results = await Promise.all([
        OrderService.cancelOrderDetails(order._id, CUSTOMER),
        OrderService.cancelOrderDetails(order._id, CUSTOMER)
    ])

    assert.equal(results.filter((result) => result.status === 'OK').length, 1)
    assert.equal(results.filter((result) => result.status === 'ERR').length, 1)
    assert.equal(products[PRODUCT_A].countInStock, 1)
    assert.equal(order.inventoryReserved, false)
})

test('deleting an unpaid reserved order releases its stock transactionally', async () => {
    await OrderService.createOrder(
        createOrderInput([{ product: PRODUCT_A, amount: 1 }], 'later_money'),
        USER_ID
    )
    const order = orders[0]

    const result = await OrderService.deleteManyOrder([order._id])

    assert.equal(result.status, 'OK')
    assert.equal(orders.length, 0)
    assert.equal(products[PRODUCT_A].countInStock, 1)
})

