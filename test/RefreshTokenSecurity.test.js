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
const { authUser } = require('../src/middleware/authMiddleware')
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
    const originalCompare = require('bcrypt').compare
    const originalCreate = RefreshToken.create
    let storedSession
    User.findOne = () => ({
        select: async (projection) => {
            assert.equal(projection, '+password')
            return {
                id: '507f1f77bcf86cd799439011',
                _id: '507f1f77bcf86cd799439011',
                password: 'hashed-pass',
                isAdmin: false
            }
        }
    })
    require('bcrypt').compare = async () => true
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
        assert.equal(storedSession.tokenHash !== response.refresh_token, true)
        assert.ok(storedSession.expiresAt instanceof Date)
    } finally {
        User.findOne = originalFindOne
        require('bcrypt').compare = originalCompare
        RefreshToken.create = originalCreate
    }
})

test('refresh reads the HttpOnly cookie, returns access token, and rejects missing cookie', async () => {
    const originalRefresh = JwtService.refreshTokenJwtService
    let usedToken
    JwtService.refreshTokenJwtService = async (token) => {
        usedToken = token
        return {
            status: 'OK',
            message: 'SUCESS',
            access_token: 'new-access',
            refresh_token: 'rotated-refresh',
            refresh_token_expires_at: Date.now() + 60_000
        }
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
        assert.equal(successResponse.cookies[0].value, 'rotated-refresh')
        assert.equal(successResponse.cookies[0].options.httpOnly, true)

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

test('refresh rotates the cookie without returning it in JSON', async () => {
    const originalRefresh = JwtService.refreshTokenJwtService
    JwtService.refreshTokenJwtService = async () => ({
        status: 'OK',
        message: 'SUCESS',
        access_token: 'new-access',
        refresh_token: 'rotated-refresh',
        refresh_token_expires_at: Date.now() + 60_000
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
        assert.equal(response.cookies[0].value, 'rotated-refresh')
        assert.equal(response.cookies[0].options.path, '/api/user')
        assert.equal(response.clearedCookies[0].options.path, '/')
    } finally {
        JwtService.refreshTokenJwtService = originalRefresh
    }
})

test('refresh rejects revoked tokens and accepts tracked active tokens', async () => {
    const originalFindOne = RefreshToken.findOne
    const originalFindOneAndUpdate = RefreshToken.findOneAndUpdate
    const originalFindById = User.findById
    const now = new Date(Date.now() + 2 * 60 * 60 * 1000)
    const userId = '507f1f77bcf86cd799439011'
    const revokedToken = jwt.sign(
        { id: userId, tokenType: 'refresh', jti: 'revoked-jti' },
        process.env.REFRESH_TOKEN,
        { expiresIn: '1h' }
    )
    const activeToken = jwt.sign(
        { id: userId, tokenType: 'refresh', jti: 'active-jti' },
        process.env.REFRESH_TOKEN,
        { expiresIn: '1h' }
    )
    const sessions = {
        [JwtService.hashRefreshToken(revokedToken)]: {
            _id: 'revoked-session',
            userId,
            jti: 'revoked-jti',
            revokedAt: new Date(),
            expiresAt: now
        },
        [JwtService.hashRefreshToken(activeToken)]: {
            _id: 'active-session',
            userId,
            jti: 'active-jti',
            revokedAt: null,
            expiresAt: now,
            previousTokenHashes: []
        }
    }
    RefreshToken.findOne = async ({ tokenHash }) => sessions[tokenHash] || null
    RefreshToken.findOneAndUpdate = async (filter, update) => {
        const session = sessions[filter.tokenHash]
        if (!session || session.revokedAt || session.expiresAt <= new Date()) return null
        session.previousTokenHashes.push(update.$addToSet.previousTokenHashes)
        session.jti = update.$set.jti
        delete sessions[filter.tokenHash]
        sessions[update.$set.tokenHash] = session
        return session
    }
    User.findById = async () => ({ _id: userId, isAdmin: true })

    try {
        const rejected = await JwtService.refreshTokenJwtService(revokedToken)
        const accepted = await JwtService.refreshTokenJwtService(activeToken)
        assert.equal(rejected.status, 'ERR')
        assert.equal(accepted.status, 'OK')
        assert.ok(accepted.access_token)
        assert.ok(accepted.refresh_token)
        assert.equal(accepted.refresh_token !== activeToken, true)
        assert.equal(jwt.verify(accepted.access_token, process.env.ACCESS_TOKEN).isAdmin, true)
        assert.equal(jwt.decode(accepted.access_token).exp - jwt.decode(accepted.access_token).iat, 15 * 60)
    } finally {
        RefreshToken.findOne = originalFindOne
        RefreshToken.findOneAndUpdate = originalFindOneAndUpdate
        User.findById = originalFindById
    }
})

test('refresh rejects invalid signature, wrong type, expired, and untracked tokens', async () => {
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
        const badSignatureToken = jwt.sign(
            { id: '507f1f77bcf86cd799439011', tokenType: 'refresh', jti: 'bad-signature' },
            'different-refresh-secret',
            { expiresIn: '1h' }
        )
        const badSignature = await JwtService.refreshTokenJwtService(badSignatureToken)
        const expiredToken = jwt.sign(
            { id: '507f1f77bcf86cd799439011', tokenType: 'refresh', jti: 'expired-jti' },
            process.env.REFRESH_TOKEN,
            { expiresIn: -1 }
        )
        const expired = await JwtService.refreshTokenJwtService(expiredToken)
        const untrackedToken = jwt.sign(
            { id: '507f1f77bcf86cd799439011', tokenType: 'refresh', jti: 'untracked-jti' },
            process.env.REFRESH_TOKEN,
            { expiresIn: '1h' }
        )
        const untracked = await JwtService.refreshTokenJwtService(untrackedToken)
        const wrongTypeToken = jwt.sign(
            { id: '507f1f77bcf86cd799439011', tokenType: 'access', jti: 'wrong-type' },
            process.env.REFRESH_TOKEN,
            { expiresIn: '1h' }
        )
        const wrongType = await JwtService.refreshTokenJwtService(wrongTypeToken)

        assert.equal(invalid.status, 'ERR')
        assert.equal(badSignature.status, 'ERR')
        assert.equal(expired.status, 'ERR')
        assert.equal(untracked.status, 'ERR')
        assert.equal(wrongType.status, 'ERR')
        assert.equal(upserted, false)
    } finally {
        RefreshToken.findOne = originalFindOne
        RefreshToken.findOneAndUpdate = originalFindOneAndUpdate
    }
})

test('a registered legacy refresh session rotates to an explicitly typed token', async () => {
    const originalFindOne = RefreshToken.findOne
    const originalFindOneAndUpdate = RefreshToken.findOneAndUpdate
    const originalFindById = User.findById
    const userId = '507f1f77bcf86cd799439011'
    const legacyToken = jwt.sign(
        { id: userId, jti: 'tracked-legacy-jti' },
        process.env.REFRESH_TOKEN,
        { expiresIn: '1h' }
    )
    const session = {
        _id: 'tracked-legacy-session',
        userId,
        jti: 'tracked-legacy-jti',
        tokenHash: JwtService.hashRefreshToken(legacyToken),
        previousTokenHashes: [],
        revokedAt: null,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000)
    }
    RefreshToken.findOne = async (filter) => (
        filter.tokenHash === session.tokenHash ? { ...session } : null
    )
    RefreshToken.findOneAndUpdate = async (filter, update) => {
        if (filter.tokenHash !== session.tokenHash) return null
        session.previousTokenHashes.push(update.$addToSet.previousTokenHashes)
        session.tokenHash = update.$set.tokenHash
        session.jti = update.$set.jti
        return { ...session }
    }
    User.findById = async () => ({ _id: userId, isAdmin: false })

    try {
        const response = await JwtService.refreshTokenJwtService(legacyToken)
        assert.equal(response.status, 'OK')
        assert.equal(jwt.verify(response.refresh_token, process.env.REFRESH_TOKEN).tokenType, 'refresh')
    } finally {
        RefreshToken.findOne = originalFindOne
        RefreshToken.findOneAndUpdate = originalFindOneAndUpdate
        User.findById = originalFindById
    }
})

test('an untracked legacy refresh token is rejected rather than reactivated', async () => {
    const originalFindOne = RefreshToken.findOne
    const originalFindOneAndUpdate = RefreshToken.findOneAndUpdate
    const legacyToken = jwt.sign(
        { id: '507f1f77bcf86cd799439011', isAdmin: false },
        process.env.REFRESH_TOKEN,
        { expiresIn: '1h' }
    )
    RefreshToken.findOne = async () => null
    let updateCalled = false
    RefreshToken.findOneAndUpdate = async () => {
        updateCalled = true
    }

    try {
        const response = await JwtService.refreshTokenJwtService(legacyToken)
        assert.equal(response.status, 'ERR')
        assert.equal(updateCalled, false)
    } finally {
        RefreshToken.findOne = originalFindOne
        RefreshToken.findOneAndUpdate = originalFindOneAndUpdate
    }
})

test('refresh rejects a deleted or inactive user and revokes their session', async () => {
    const originalFindOne = RefreshToken.findOne
    const originalFindOneAndUpdate = RefreshToken.findOneAndUpdate
    const originalFindById = User.findById
    const userId = '507f1f77bcf86cd799439011'
    const token = jwt.sign(
        { id: userId, tokenType: 'refresh', jti: 'deleting-user-jti' },
        process.env.REFRESH_TOKEN,
        { expiresIn: '1h' }
    )
    const session = {
        _id: 'deleting-user-session',
        userId,
        jti: 'deleting-user-jti',
        revokedAt: null,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000)
    }
    let revoked = false
    RefreshToken.findOne = async () => session
    RefreshToken.findOneAndUpdate = async (filter, update) => {
        if (filter._id === session._id && update.$set.revokedAt) {
            revoked = true
        }
    }
    User.findById = async () => null

    try {
        const response = await JwtService.refreshTokenJwtService(token)
        assert.equal(response.status, 'ERR')
        assert.equal(revoked, true)

        User.findById = async () => ({
            _id: userId,
            isAdmin: false,
            isActive: false
        })

        test('access tokens are rejected when their user no longer exists or is inactive', async () => {
            const originalFindById = User.findById
            const token = jwt.sign(
                { id: '507f1f77bcf86cd799439011', isAdmin: true },
                process.env.ACCESS_TOKEN,
                { expiresIn: '15m' }
            )
            const response = createResponse()
            let nextCalled = false
            User.findById = async () => null

            try {
                await authUser({
                    headers: { token: `Bearer ${token}` }
                }, response, () => {
                    nextCalled = true
                })

                assert.equal(response.statusCode, 401)
                assert.equal(nextCalled, false)

                User.findById = async () => ({
                    _id: '507f1f77bcf86cd799439011',
                    isAdmin: false,
                    isActive: false
                })
                const inactiveResponse = createResponse()
                await authUser({
                    headers: { token: `Bearer ${token}` }
                }, inactiveResponse, () => {
                    nextCalled = true
                })
                assert.equal(inactiveResponse.statusCode, 401)
                assert.equal(nextCalled, false)
            } finally {
                User.findById = originalFindById
            }
        })
        revoked = false
        const inactiveResponse = await JwtService.refreshTokenJwtService(token)
        assert.equal(inactiveResponse.status, 'ERR')
        assert.equal(revoked, true)
    } finally {
        RefreshToken.findOne = originalFindOne
        RefreshToken.findOneAndUpdate = originalFindOneAndUpdate
        User.findById = originalFindById
    }
})

test('rotation accepts the new token, rejects and revokes on reuse of the old token', async () => {
    const originalFindOne = RefreshToken.findOne
    const originalFindOneAndUpdate = RefreshToken.findOneAndUpdate
    const originalFindById = User.findById
    const userId = '507f1f77bcf86cd799439011'
    const oldToken = jwt.sign(
        { id: userId, tokenType: 'refresh', jti: 'rotation-jti' },
        process.env.REFRESH_TOKEN,
        { expiresIn: '1h' }
    )
    const session = {
        _id: 'rotation-session',
        userId,
        jti: 'rotation-jti',
        tokenHash: JwtService.hashRefreshToken(oldToken),
        previousTokenHashes: [],
        revokedAt: null,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000)
    }
    RefreshToken.findOne = async (filter) => {
        if (filter.tokenHash === session.tokenHash) return { ...session }
        if (filter.previousTokenHashes && session.previousTokenHashes.includes(filter.previousTokenHashes)) {
            return { ...session }
        }
        return null
    }
    RefreshToken.findOneAndUpdate = async (filter, update) => {
        if (filter.tokenHash === session.tokenHash && !session.revokedAt) {
            session.previousTokenHashes.push(update.$addToSet.previousTokenHashes)
            session.tokenHash = update.$set.tokenHash
            session.jti = update.$set.jti
            return { ...session }
        }
        if (filter._id === session._id && update.$set.revokedAt) {
            session.revokedAt = update.$set.revokedAt
        }
        return null
    }
    User.findById = async () => ({ _id: userId, isAdmin: false })

    try {
        const rotated = await JwtService.refreshTokenJwtService(oldToken)
        assert.equal(rotated.status, 'OK')
        assert.equal(rotated.refresh_token !== oldToken, true)
        assert.equal(
            session.tokenHash === JwtService.hashRefreshToken(rotated.refresh_token),
            true
        )

        const newTokenResponse = await JwtService.refreshTokenJwtService(rotated.refresh_token)
        assert.equal(newTokenResponse.status, 'OK')

        const reused = await JwtService.refreshTokenJwtService(oldToken)
        assert.equal(reused.status, 'ERR')
        assert.ok(session.revokedAt instanceof Date)
        assert.equal(
            (await JwtService.refreshTokenJwtService(newTokenResponse.refresh_token)).status,
            'ERR'
        )
    } finally {
        RefreshToken.findOne = originalFindOne
        RefreshToken.findOneAndUpdate = originalFindOneAndUpdate
        User.findById = originalFindById
    }
})

test('concurrent refresh attempts cannot both rotate one session token', async () => {
    const originalFindOne = RefreshToken.findOne
    const originalFindOneAndUpdate = RefreshToken.findOneAndUpdate
    const originalFindById = User.findById
    const userId = '507f1f77bcf86cd799439011'
    const token = jwt.sign(
        { id: userId, tokenType: 'refresh', jti: 'concurrent-jti' },
        process.env.REFRESH_TOKEN,
        { expiresIn: '1h' }
    )
    const session = {
        _id: 'concurrent-session',
        userId,
        jti: 'concurrent-jti',
        tokenHash: JwtService.hashRefreshToken(token),
        previousTokenHashes: [],
        revokedAt: null,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000)
    }
    RefreshToken.findOne = async (filter) => {
        if (filter.tokenHash === session.tokenHash) return { ...session }
        if (filter.previousTokenHashes && session.previousTokenHashes.includes(filter.previousTokenHashes)) {
            return { ...session }
        }
        return null
    }
    RefreshToken.findOneAndUpdate = async (filter, update) => {
        if (filter.tokenHash === session.tokenHash && !session.revokedAt) {
            session.previousTokenHashes.push(update.$addToSet.previousTokenHashes)
            session.tokenHash = update.$set.tokenHash
            session.jti = update.$set.jti
            return { ...session }
        }
        if (filter._id === session._id && update.$set.revokedAt) {
            session.revokedAt = update.$set.revokedAt
        }
        return null
    }
    User.findById = async () => ({ _id: userId, isAdmin: false })

    try {
        const results = await Promise.all([
            JwtService.refreshTokenJwtService(token),
            JwtService.refreshTokenJwtService(token)
        ])
        assert.equal(results.filter((result) => result.status === 'OK').length, 1)
        assert.equal(results.filter((result) => result.status === 'ERR').length, 1)
        assert.ok(session.revokedAt instanceof Date)
    } finally {
        RefreshToken.findOne = originalFindOne
        RefreshToken.findOneAndUpdate = originalFindOneAndUpdate
        User.findById = originalFindById
    }
})

test('logout revokes the session and clears cookie with matching attributes', async () => {
    const originalFindOneAndUpdate = RefreshToken.findOneAndUpdate
    const token = jwt.sign(
        { id: '507f1f77bcf86cd799439011', jti: 'logout-jti' },
        process.env.REFRESH_TOKEN,
        { expiresIn: '1h' }
    )
    let updateFilter
    let updateBody
    RefreshToken.findOneAndUpdate = async (filter, update) => {
        updateFilter = filter
        updateBody = update
    }
    const response = createResponse()

    try {
        await UserController.logoutUser({
            cookies: { refresh_token: token }
        }, response)

        assert.deepEqual(updateFilter.$or, [
            { tokenHash: JwtService.hashRefreshToken(token) },
            { previousTokenHashes: JwtService.hashRefreshToken(token) }
        ])
        assert.ok(updateBody.$set.revokedAt instanceof Date)
        assert.equal(response.statusCode, 200)
        assert.equal(response.body.status, 'OK')
        assert.deepEqual(response.clearedCookies[0].options, getRefreshCookieOptions(true))
        assert.equal(response.clearedCookies[1].options.path, '/')
    } finally {
        RefreshToken.findOneAndUpdate = originalFindOneAndUpdate
    }
})
