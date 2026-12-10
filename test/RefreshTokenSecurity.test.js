const test = require('node:test')
const assert = require('node:assert/strict')
const jwt = require('jsonwebtoken')

process.env.ACCESS_TOKEN = 'refresh-security-access-secret'
process.env.REFRESH_TOKEN = 'refresh-security-refresh-secret'

const User = require('../src/models/UserModel')
const RefreshToken = require('../src/models/RefreshTokenModel')
const UserService = require('../src/services/UserService')
const JwtService = require('../src/services/JwtService')
const UserController = require('../src/controllers/UserController')
const {
    getAllowedOrigins,
    getRefreshCookieOptions,
    requireTrustedOrigin
} = require('../src/config/authSecurity')

const createResponse = () => ({
    statusCode: null,
    body: null,
    cookies: [],
    clearedCookies: [],
    status(code) {
        this.statusCode = code
        return this
    },
    json(body) {
        this.body = body
        return this
    },
    cookie(name, value, options) {
        this.cookies.push({ name, value, options })
        return this
    },
    clearCookie(name, options) {
        this.clearedCookies.push({ name, options })
        return this
    }
})

test('login sends refresh token only as an HttpOnly cookie', async () => {
    const originalLogin = UserService.loginUser
    UserService.loginUser = async () => ({
        status: 'OK',
        message: 'SUCCESS',
        access_token: 'access-value',
        refresh_token: 'refresh-value'
    })
    const response = createResponse()

    try {
        await UserController.loginUser({
            body: { email: 'person@example.com', password: 'pass' }
        }, response)

        assert.equal(response.statusCode, 200)
        assert.deepEqual(response.body, {
            status: 'OK',
            message: 'SUCCESS',
            access_token: 'access-value'
        })
        assert.deepEqual(response.cookies[0], {
            name: 'refresh_token',
            value: 'refresh-value',
            options: getRefreshCookieOptions()
        })
        assert.equal(response.cookies[0].options.httpOnly, true)
        assert.equal(response.clearedCookies[0].options.path, '/')
    } finally {
        UserService.loginUser = originalLogin
    }
})

test('refresh cookie options support local HTTP and production HTTPS', () => {
    const originalNodeEnv = process.env.NODE_ENV
    const originalSameSite = process.env.REFRESH_COOKIE_SAME_SITE

    try {
        process.env.NODE_ENV = 'development'
        delete process.env.REFRESH_COOKIE_SAME_SITE
        const localOptions = getRefreshCookieOptions()
        assert.equal(localOptions.secure, false)
        assert.equal(localOptions.sameSite, 'lax')
        assert.equal(localOptions.path, '/api/user')

        process.env.NODE_ENV = 'production'
        const productionOptions = getRefreshCookieOptions()
        assert.equal(productionOptions.secure, true)
        assert.equal(productionOptions.sameSite, 'none')
        assert.equal(productionOptions.maxAge, 365 * 24 * 60 * 60 * 1000)
    } finally {
        if (originalNodeEnv === undefined) {
            delete process.env.NODE_ENV
        } else {
            process.env.NODE_ENV = originalNodeEnv
        }
        if (originalSameSite === undefined) {
            delete process.env.REFRESH_COOKIE_SAME_SITE
        } else {
            process.env.REFRESH_COOKIE_SAME_SITE = originalSameSite
        }
    }
})

test('refresh and logout reject untrusted or missing browser origins', () => {
    const originalFrontendOrigin = process.env.FRONTEND_ORIGIN
    process.env.FRONTEND_ORIGIN = 'https://shop.example'
    const createRequest = (origin) => ({
        get: (name) => name === 'origin' ? origin : undefined
    })
    const createOriginResponse = () => ({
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
    })

    try {
        assert.deepEqual(getAllowedOrigins(), ['https://shop.example'])
        const deniedResponse = createOriginResponse()
        requireTrustedOrigin(createRequest('https://attacker.example'), deniedResponse, () => {
            assert.fail('untrusted origin must not be allowed')
        })
        assert.equal(deniedResponse.statusCode, 403)

        const missingResponse = createOriginResponse()
        requireTrustedOrigin(createRequest(undefined), missingResponse, () => {
            assert.fail('missing origin must not be allowed')
        })
        assert.equal(missingResponse.statusCode, 403)

        let allowed = false
        requireTrustedOrigin(createRequest('https://shop.example'), createOriginResponse(), () => {
            allowed = true
        })
        assert.equal(allowed, true)
    } finally {
        if (originalFrontendOrigin === undefined) {
            delete process.env.FRONTEND_ORIGIN
        } else {
            process.env.FRONTEND_ORIGIN = originalFrontendOrigin
        }
    }
})

test('signup sends refresh token only as an HttpOnly cookie', async () => {
    const originalCreate = UserService.createUser
    const originalLogin = UserService.loginUser
    UserService.createUser = async () => ({ status: 'OK' })
    UserService.loginUser = async () => ({
        status: 'OK',
        message: 'SUCCESS',
        access_token: 'access-value',
        refresh_token: 'refresh-value'
    })
    const response = createResponse()

    try {
        await UserController.createUser({
            body: {
                email: 'person@example.com',
                password: 'pass',
                confirmPassword: 'pass'
            }
        }, response)

        assert.equal(response.body.refresh_token, undefined)
        assert.equal(response.body.access_token, 'access-value')
        assert.equal(response.cookies[0].options.httpOnly, true)
    } finally {
        UserService.createUser = originalCreate
        UserService.loginUser = originalLogin
    }
})

test('login persists only a hash of the issued refresh token', async () => {
    const originalFindOne = User.findOne
    const originalCompare = require('bcrypt').compareSync
    const originalCreate = RefreshToken.create
    let storedSession
    User.findOne = async () => ({
        id: '507f1f77bcf86cd799439011',
        _id: '507f1f77bcf86cd799439011',
        password: 'hashed-pass',
        isAdmin: false
    })
    require('bcrypt').compareSync = () => true
    RefreshToken.create = async (session) => {
        storedSession = session
        return session
    }

    try {
        const response = await UserService.loginUser({
            email: 'person@example.com',
            password: 'pass'
        })
        const payload = jwt.verify(response.refresh_token, process.env.REFRESH_TOKEN)

        assert.equal(response.status, 'OK')
        assert.ok(payload.jti)
        assert.equal(storedSession.jti, payload.jti)
        assert.equal(
            storedSession.tokenHash,
            JwtService.hashRefreshToken(response.refresh_token)
        )
        assert.notEqual(storedSession.tokenHash, response.refresh_token)
        assert.ok(storedSession.expiresAt instanceof Date)
    } finally {
        User.findOne = originalFindOne
        require('bcrypt').compareSync = originalCompare
        RefreshToken.create = originalCreate
    }
})

test('refresh reads the HttpOnly cookie, returns access token, and rejects missing cookie', async () => {
    const originalRefresh = JwtService.refreshTokenJwtService
    let usedToken
    JwtService.refreshTokenJwtService = async (token) => {
        usedToken = token
        return { status: 'OK', message: 'SUCESS', access_token: 'new-access' }
    }
    const successResponse = createResponse()

    try {
        await UserController.refreshToken({
            cookies: { refresh_token: 'cookie-refresh' },
            headers: { token: 'Bearer attacker-controlled' }
        }, successResponse)

        assert.equal(usedToken, 'cookie-refresh')
        assert.equal(successResponse.statusCode, 200)
        assert.deepEqual(successResponse.body, {
            status: 'OK',
            message: 'SUCESS',
            access_token: 'new-access'
        })

        const missingResponse = createResponse()
        await UserController.refreshToken({ cookies: {}, headers: {} }, missingResponse)
        assert.equal(missingResponse.statusCode, 401)
        assert.equal(missingResponse.body.status, 'ERR')
        assert.equal(missingResponse.clearedCookies[0].name, 'refresh_token')
        assert.equal(missingResponse.clearedCookies[0].options.path, '/api/user')
        assert.equal(missingResponse.clearedCookies[1].options.path, '/')
    } finally {
        JwtService.refreshTokenJwtService = originalRefresh
    }
})

test('refresh upgrades legacy cookie path without returning the token or marker in JSON', async () => {
    const originalRefresh = JwtService.refreshTokenJwtService
    JwtService.refreshTokenJwtService = async () => ({
        status: 'OK',
        message: 'SUCESS',
        access_token: 'new-access',
        upgrade_legacy_cookie: true
    })
    const response = createResponse()

    try {
        await UserController.refreshToken({
            cookies: { refresh_token: 'legacy-cookie-token' },
            headers: {}
        }, response)

        assert.deepEqual(response.body, {
            status: 'OK',
            message: 'SUCESS',
            access_token: 'new-access'
        })
        assert.equal(response.cookies[0].value, 'legacy-cookie-token')
        assert.equal(response.cookies[0].options.path, '/api/user')
        assert.equal(response.clearedCookies[0].options.path, '/')
    } finally {
        JwtService.refreshTokenJwtService = originalRefresh
    }
})

test('refresh rejects revoked tokens and accepts tracked active tokens', async () => {
    const originalFindOne = RefreshToken.findOne
    const now = new Date(Date.now() + 60_000)
    const revokedToken = jwt.sign(
        { id: '507f1f77bcf86cd799439011', isAdmin: false, jti: 'revoked-jti' },
        process.env.REFRESH_TOKEN,
        { expiresIn: '1h' }
    )
    const activeToken = jwt.sign(
        { id: '507f1f77bcf86cd799439011', isAdmin: false, jti: 'active-jti' },
        process.env.REFRESH_TOKEN,
        { expiresIn: '1h' }
    )
    RefreshToken.findOne = async ({ tokenHash }) => {
        if (tokenHash === JwtService.hashRefreshToken(revokedToken)) {
            return {
                jti: 'revoked-jti',
                revokedAt: new Date(),
                expiresAt: now
            }
        }
        return {
            jti: 'active-jti',
            revokedAt: null,
            expiresAt: now
        }
    }

    try {
        const rejected = await JwtService.refreshTokenJwtService(revokedToken)
        const accepted = await JwtService.refreshTokenJwtService(activeToken)
        assert.equal(rejected.status, 'ERR')
        assert.equal(accepted.status, 'OK')
        assert.ok(accepted.access_token)
        assert.equal(jwt.decode(accepted.access_token).exp - jwt.decode(accepted.access_token).iat, 15 * 60)
    } finally {
        RefreshToken.findOne = originalFindOne
    }
})

test('refresh rejects invalid, expired, and untracked new tokens', async () => {
    const originalFindOne = RefreshToken.findOne
    const originalFindOneAndUpdate = RefreshToken.findOneAndUpdate
    let upserted = false
    RefreshToken.findOne = async () => null
    RefreshToken.findOneAndUpdate = async () => {
        upserted = true
        return null
    }

    try {
        const invalid = await JwtService.refreshTokenJwtService('not-a-jwt')
        const expiredToken = jwt.sign(
            { id: '507f1f77bcf86cd799439011', jti: 'expired-jti' },
            process.env.REFRESH_TOKEN,
            { expiresIn: -1 }
        )
        const expired = await JwtService.refreshTokenJwtService(expiredToken)
        const untrackedToken = jwt.sign(
            { id: '507f1f77bcf86cd799439011', jti: 'untracked-jti' },
            process.env.REFRESH_TOKEN,
            { expiresIn: '1h' }
        )
        const untracked = await JwtService.refreshTokenJwtService(untrackedToken)

        assert.equal(invalid.status, 'ERR')
        assert.equal(expired.status, 'ERR')
        assert.equal(untracked.status, 'ERR')
        assert.equal(upserted, false)
    } finally {
        RefreshToken.findOne = originalFindOne
        RefreshToken.findOneAndUpdate = originalFindOneAndUpdate
    }
})

test('a valid legacy refresh token is migrated without storing the raw token', async () => {
    const originalFindOne = RefreshToken.findOne
    const originalFindOneAndUpdate = RefreshToken.findOneAndUpdate
    const legacyToken = jwt.sign(
        { id: '507f1f77bcf86cd799439011', isAdmin: false },
        process.env.REFRESH_TOKEN,
        { expiresIn: '1h' }
    )
    let migratedHash
    RefreshToken.findOne = async () => null
    RefreshToken.findOneAndUpdate = async (filter, update) => {
        migratedHash = update.$setOnInsert.tokenHash
        return {
            jti: undefined,
            revokedAt: null,
            expiresAt: update.$setOnInsert.expiresAt
        }
    }

    try {
        const response = await JwtService.refreshTokenJwtService(legacyToken)
        assert.equal(response.status, 'OK')
        assert.equal(response.upgrade_legacy_cookie, true)
        assert.equal(migratedHash, JwtService.hashRefreshToken(legacyToken))
        assert.notEqual(migratedHash, legacyToken)
    } finally {
        RefreshToken.findOne = originalFindOne
        RefreshToken.findOneAndUpdate = originalFindOneAndUpdate
    }
})

test('logout revokes the session and clears cookie with matching attributes', async () => {
    const originalFindOne = RefreshToken.findOne
    const token = jwt.sign(
        { id: '507f1f77bcf86cd799439011', jti: 'logout-jti' },
        process.env.REFRESH_TOKEN,
        { expiresIn: '1h' }
    )
    let saved = false
    const storedSession = {
        revokedAt: null,
        async save() {
            saved = true
        }
    }
    RefreshToken.findOne = async () => storedSession
    const response = createResponse()

    try {
        await UserController.logoutUser({
            cookies: { refresh_token: token }
        }, response)

        assert.equal(saved, true)
        assert.equal(response.statusCode, 200)
        assert.equal(response.body.status, 'OK')
        assert.deepEqual(response.clearedCookies[0].options, getRefreshCookieOptions(true))
        assert.equal(response.clearedCookies[1].options.path, '/')
    } finally {
        RefreshToken.findOne = originalFindOne
    }
})
