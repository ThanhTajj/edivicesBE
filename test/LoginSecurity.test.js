const test = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const bcrypt = require('bcrypt')

process.env.ACCESS_TOKEN = 'review-007-access-secret'
process.env.REFRESH_TOKEN = 'review-007-refresh-secret'

const User = require('../src/models/UserModel')
const RefreshToken = require('../src/models/RefreshTokenModel')
const UserService = require('../src/services/UserService')
const UserController = require('../src/controllers/UserController')
const { createLoginRateLimiter } = require('../src/middleware/loginRateLimit')

const invokeLimiter = async (limiter, { ip = '192.0.2.1', email } = {}) => {
    const response = {
        statusCode: 200,
        headers: {},
        body: null,
        status(code) {
            this.statusCode = code
            return this
        },
        set(name, value) {
            this.headers[name] = value
            return this
        },
        json(body) {
            this.body = body
            return this
        }
    }
    let nextCalled = false

    await limiter({
        body: { email },
        socket: { remoteAddress: ip }
    }, response, (error) => {
        if (error) {
            throw error
        }
        nextCalled = true
    })

    return { ...response, nextCalled }
}

test('login limiter combines IP and normalized identity and expires temporary limits', async () => {
    let currentTime = 1000
    const limiter = createLoginRateLimiter({
        windowMs: 1000,
        maxAttemptsPerIp: 20,
        maxAttemptsPerIpAndIdentity: 2,
        now: () => currentTime
    })

    assert.equal((await invokeLimiter(limiter, { email: 'Person@Example.com' })).nextCalled, true)
    assert.equal((await invokeLimiter(limiter, { email: 'person@example.com' })).nextCalled, true)

    const limited = await invokeLimiter(limiter, { email: 'PERSON@example.com' })
    assert.equal(limited.statusCode, 429)
    assert.equal(limited.nextCalled, false)
    assert.equal(limited.headers['Retry-After'], '1')
    assert.deepEqual(limited.body, {
        status: 'ERR',
        message: 'Too many login attempts. Please try again later.'
    })
    assert.equal(JSON.stringify(limited.body).includes('person@example.com'), false)

    assert.equal((await invokeLimiter(limiter, {
        ip: '192.0.2.2',
        email: 'person@example.com'
    })).nextCalled, true)
    assert.equal((await invokeLimiter(limiter, { email: 'other@example.com' })).nextCalled, true)

    currentTime += 1000
    assert.equal((await invokeLimiter(limiter, { email: 'person@example.com' })).nextCalled, true)
})

test('login limiter also caps attempts across different identities from one IP', async () => {
    const limiter = createLoginRateLimiter({
        windowMs: 60_000,
        maxAttemptsPerIp: 2,
        maxAttemptsPerIpAndIdentity: 10
    })

    assert.equal((await invokeLimiter(limiter, { email: 'one@example.com' })).nextCalled, true)
    assert.equal((await invokeLimiter(limiter, { email: 'two@example.com' })).nextCalled, true)
    const limited = await invokeLimiter(limiter, { email: 'three@example.com' })

    assert.equal(limited.statusCode, 429)
    assert.equal(limited.nextCalled, false)
})

test('login limiter hashes IP and identity values before using them as store keys', async () => {
    const keys = []
    const limiter = createLoginRateLimiter({
        now: () => 1000,
        store: {
            async consume(key, now, windowMs) {
                keys.push(key)
                return { allowed: true, resetAt: now + windowMs }
            }
        }
    })

    await invokeLimiter(limiter, {
        ip: '192.0.2.123',
        email: 'private.person@example.com'
    })

    assert.equal(keys.length, 2)
    assert.equal(keys.some((key) => key.includes('192.0.2.123')), false)
    assert.equal(keys.some((key) => key.includes('private.person@example.com')), false)
})

test('the Express sign-in route returns a generic 429 without invoking the controller again', async () => {
    const express = require('express')
    const UserRouter = require('../src/routes/UserRouter')
    const originalLogin = UserService.loginUser
    const originalFrontendOrigin = process.env.FRONTEND_ORIGIN
    let loginCalls = 0
    const app = express()
    app.use(express.json())
    app.use('/api/user', UserRouter)
    UserService.loginUser = async () => {
        loginCalls += 1
        return { status: 'ERR', message: 'Email or password is incorrect' }
    }

    process.env.FRONTEND_ORIGIN = 'http://review.test'
    const server = app.listen(0, '127.0.0.1')
    await new Promise((resolve) => server.once('listening', resolve))

    const sendLogin = () => new Promise((resolve, reject) => {
        const request = http.request({
            hostname: '127.0.0.1',
            port: server.address().port,
            path: '/api/user/sign-in',
            method: 'POST',
            headers: {
                Origin: 'http://review.test',
                'Content-Type': 'application/json'
            }
        }, (response) => {
            let body = ''
            response.setEncoding('utf8')
            response.on('data', (chunk) => {
                body += chunk
            })
            response.on('end', () => {
                resolve({
                    statusCode: response.statusCode,
                    retryAfter: response.headers['retry-after'],
                    body: JSON.parse(body)
                })
            })
        })
        request.on('error', reject)
        request.end(JSON.stringify({
            email: 'person@example.com',
            password: 'not-logged-or-keyed'
        }))
    })

    try {
        for (let attempt = 0; attempt < 5; attempt += 1) {
            assert.equal((await sendLogin()).statusCode, 200)
        }

        const limited = await sendLogin()
        assert.equal(limited.statusCode, 429)
        assert.ok(Number(limited.retryAfter) > 0)
        assert.deepEqual(limited.body, {
            status: 'ERR',
            message: 'Too many login attempts. Please try again later.'
        })
        assert.equal(JSON.stringify(limited.body).includes('person@example.com'), false)
        assert.equal(loginCalls, 5)
    } finally {
        UserService.loginUser = originalLogin
        if (originalFrontendOrigin === undefined) {
            delete process.env.FRONTEND_ORIGIN
        } else {
            process.env.FRONTEND_ORIGIN = originalFrontendOrigin
        }
        await new Promise((resolve, reject) => {
            server.close((error) => error ? reject(error) : resolve())
        })
    }
})

test('signup hashes asynchronously and login compares asynchronously without account lockout', async () => {
    const originalFindOne = User.findOne
    const originalCreate = User.create
    const originalRefreshCreate = RefreshToken.create
    const originalHashSync = bcrypt.hashSync
    const originalCompareSync = bcrypt.compareSync
    const storedUserId = '507f1f77bcf86cd799439011'
    let createdUser
    let lookupCount = 0

    bcrypt.hashSync = () => {
        throw new Error('Synchronous bcrypt hash was called')
    }
    bcrypt.compareSync = () => {
        throw new Error('Synchronous bcrypt compare was called')
    }
    User.findOne = () => {
        lookupCount += 1
        if (lookupCount === 1) {
            return Promise.resolve(null)
        }
        if (lookupCount === 4) {
            return {
                select: async () => null
            }
        }
        return {
            select: async (projection) => {
                assert.equal(projection, '+password')
                return createdUser
            }
        }
    }
    User.create = async (user) => {
        createdUser = {
            ...user,
            _id: storedUserId,
            id: storedUserId,
            isAdmin: false
        }
        return createdUser
    }
    RefreshToken.create = async (session) => session

    try {
        const signup = await UserService.createUser({
            email: 'person@example.com',
            password: 'correct horse battery staple'
        })
        assert.equal(signup.status, 'OK')
        assert.notEqual(createdUser.password, 'correct horse battery staple')
        assert.equal(await bcrypt.compare('correct horse battery staple', createdUser.password), true)

        const login = await UserService.loginUser({
            email: 'person@example.com',
            password: 'correct horse battery staple'
        })
        assert.equal(login.status, 'OK')
        assert.equal(Object.prototype.hasOwnProperty.call(login, 'password'), false)
        assert.equal(Object.prototype.hasOwnProperty.call(login, 'refresh_token_hash'), false)

        const wrongPassword = await UserService.loginUser({
            email: 'person@example.com',
            password: 'incorrect password'
        })
        assert.deepEqual(wrongPassword, {
            status: 'ERR',
            message: 'Email or password is incorrect'
        })

        const unknownAccount = await UserService.loginUser({
            email: 'unknown@example.com',
            password: 'incorrect password'
        })
        assert.deepEqual(unknownAccount, wrongPassword)
    } finally {
        User.findOne = originalFindOne
        User.create = originalCreate
        RefreshToken.create = originalRefreshCreate
        bcrypt.hashSync = originalHashSync
        bcrypt.compareSync = originalCompareSync
    }
})

test('login controller returns a generic server error without exposing service details', async () => {
    const originalLogin = UserService.loginUser
    const response = {
        statusCode: null,
        body: null,
        status(code) {
            this.statusCode = code
            return this
        },
        json(body) {
            this.body = body
            return this
        }
    }
    UserService.loginUser = async () => {
        throw new Error('sensitive backend detail')
    }

    try {
        await UserController.loginUser({
            body: { email: 'person@example.com', password: 'password' }
        }, response)

        assert.equal(response.statusCode, 500)
        assert.deepEqual(response.body, {
            status: 'ERR',
            message: 'Unable to sign in'
        })
    } finally {
        UserService.loginUser = originalLogin
    }
})
