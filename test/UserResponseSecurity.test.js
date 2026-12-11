const test = require('node:test')
const assert = require('node:assert/strict')
const User = require('../src/models/UserModel')
const Product = require('../src/models/ProductModel')
const UserController = require('../src/controllers/UserController')
const UserService = require('../src/services/UserService')

const passwordSentinel = 'TEST_ONLY_PASSWORD_HASH'

const createUser = (id = '507f1f77bcf86cd799439011') => new User({
    _id: id,
    name: 'Taylor',
    email: 'taylor@example.com',
    phone: '0123456789',
    password: passwordSentinel
})

const invokeController = async (controller, req) => {
    const res = {
        statusCode: null,
        body: null,
        status(statusCode) {
            this.statusCode = statusCode
            return this
        },
        json(body) {
            this.body = JSON.parse(JSON.stringify(body))
            return this
        }
    }

    await controller(req, res)
    return res
}

test('User schema excludes password from query results and serialization', () => {
    assert.equal(User.schema.path('password').options.select, false)

    const user = createUser()
    const jsonUser = JSON.parse(JSON.stringify(user))
    const objectUser = user.toObject()

    assert.equal(Object.hasOwn(jsonUser, 'password'), false)
    assert.equal(Object.hasOwn(objectUser, 'password'), false)
    assert.equal(jsonUser.name, 'Taylor')
    assert.equal(jsonUser.email, 'taylor@example.com')
})

test('getDetailsUser response omits password and retains profile fields', async () => {
    const originalGetDetailsUser = UserService.getDetailsUser
    UserService.getDetailsUser = async () => ({
        status: 'OK',
        message: 'SUCESS',
        data: createUser()
    })

    try {
        const response = await invokeController(UserController.getDetailsUser, {
            params: { id: '507f1f77bcf86cd799439011' }
        })
        const responseJson = JSON.stringify(response.body)

        assert.equal(response.statusCode, 200)
        assert.equal(Object.hasOwn(response.body.data, 'password'), false)
        assert.equal(responseJson.includes(passwordSentinel), false)
        assert.equal(response.body.data.name, 'Taylor')
        assert.equal(response.body.data.email, 'taylor@example.com')
        assert.equal(response.body.data.phone, '0123456789')
    } finally {
        UserService.getDetailsUser = originalGetDetailsUser
    }
})

test('getAllUser response omits password and retains user profile fields', async () => {
    const originalGetAllUser = UserService.getAllUser
    UserService.getAllUser = async () => ({
        status: 'OK',
        message: 'Success',
        data: [createUser()]
    })

    try {
        const response = await invokeController(UserController.getAllUser, {})
        const responseJson = JSON.stringify(response.body)
        const [user] = response.body.data

        assert.equal(response.statusCode, 200)
        assert.equal(Object.hasOwn(user, 'password'), false)
        assert.equal(responseJson.includes(passwordSentinel), false)
        assert.equal(user.name, 'Taylor')
        assert.equal(user.email, 'taylor@example.com')
        assert.equal(user.phone, '0123456789')
    } finally {
        UserService.getAllUser = originalGetAllUser
    }
})

test('updateUser response omits password and retains updated profile fields', async () => {
    const originalUpdateUser = UserService.updateUser
    UserService.updateUser = async () => ({
        status: 'OK',
        message: 'SUCCESS',
        data: createUser()
    })

    try {
        const response = await invokeController(UserController.updateUser, {
            params: { id: '507f1f77bcf86cd799439011' },
            body: { name: 'Taylor' }
        })
        const responseJson = JSON.stringify(response.body)

        assert.equal(response.statusCode, 200)
        assert.equal(Object.hasOwn(response.body.data, 'password'), false)
        assert.equal(responseJson.includes(passwordSentinel), false)
        assert.equal(response.body.data.name, 'Taylor')
        assert.equal(response.body.data.email, 'taylor@example.com')
        assert.equal(response.body.data.phone, '0123456789')
    } finally {
        UserService.updateUser = originalUpdateUser
    }
})

test('populated User serialization omits password while retaining reviewer details', () => {
    const user = createUser()
    const product = new Product({
        name: 'Product',
        image: 'image',
        type: '507f1f77bcf86cd799439012',
        price: 1,
        countInStock: 1,
        ratedUsers: [{ user: user._id, rating: 5 }]
    })
    product.ratedUsers[0].user = user

    const responseJson = JSON.stringify(product)
    const response = JSON.parse(responseJson)
    const populatedUser = response.ratedUsers[0].user

    assert.equal(Object.hasOwn(populatedUser, 'password'), false)
    assert.equal(responseJson.includes(passwordSentinel), false)
    assert.equal(populatedUser.name, 'Taylor')
    assert.equal(populatedUser.email, 'taylor@example.com')
})
