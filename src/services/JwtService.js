const jwt = require('jsonwebtoken')
const crypto = require('crypto')
const RefreshToken = require('../models/RefreshTokenModel')
const User = require('../models/UserModel')
const { REFRESH_TOKEN_TTL_MS } = require('../config/authSecurity')
const dotenv = require('dotenv');
dotenv.config()

const ACCESS_TOKEN_EXPIRES_IN = '15m'
const REFRESH_TOKEN_EXPIRES_IN = '365d'
const INVALID_REFRESH_RESPONSE = {
    status: 'ERR',
    message: 'Refresh token is invalid or expired'
}

const genneralAccessToken = async (payload) => {
    const access_token = jwt.sign({
        ...payload
    }, process.env.ACCESS_TOKEN, { expiresIn: ACCESS_TOKEN_EXPIRES_IN })

    return access_token
}

const genneralRefreshToken = async (payload, expiresAt) => {
    const expiresIn = expiresAt
        ? Math.floor((expiresAt.getTime() - Date.now()) / 1000)
        : REFRESH_TOKEN_EXPIRES_IN
    const refresh_token = jwt.sign({
        ...payload
    }, process.env.REFRESH_TOKEN, { expiresIn })

    return refresh_token
}

const hashRefreshToken = (token) => crypto.createHash('sha256').update(token).digest('hex')

const refreshTokenJwtService = async (token) => {
    let claims
    try {
        claims = jwt.verify(token, process.env.REFRESH_TOKEN, { algorithms: ['HS256'] })
    } catch {
        return INVALID_REFRESH_RESPONSE
    }

    if (
        !claims?.id
        || !claims?.exp
        || (claims.tokenType && claims.tokenType !== 'refresh')
    ) {
        return INVALID_REFRESH_RESPONSE
    }

    const tokenHash = hashRefreshToken(token)
    const now = new Date()
    const storedToken = await RefreshToken.findOne({ tokenHash })

    if (!storedToken) {
        const reusedSession = await RefreshToken.findOne({
            previousTokenHashes: tokenHash,
            revokedAt: null
        })
        if (reusedSession) {
            await RefreshToken.findOneAndUpdate(
                { _id: reusedSession._id, revokedAt: null },
                { $set: { revokedAt: now } }
            )
        }
        return INVALID_REFRESH_RESPONSE
    }

    const trackedLegacyRefresh = claims.tokenType === undefined
        && claims.jti
        && storedToken.jti === claims.jti
    if (claims.tokenType !== 'refresh' && !trackedLegacyRefresh) {
        return INVALID_REFRESH_RESPONSE
    }

    if (
        storedToken.revokedAt
        || storedToken.expiresAt <= now
        || storedToken.userId.toString() !== claims.id
        || (claims.jti && storedToken.jti !== claims.jti)
        || claims.exp * 1000 > storedToken.expiresAt.getTime() + 1000
    ) {
        return INVALID_REFRESH_RESPONSE
    }

    const currentUser = await User.findById(storedToken.userId)
    if (!currentUser || currentUser.isDisabled === true || currentUser.isActive === false) {
        await RefreshToken.findOneAndUpdate(
            { _id: storedToken._id, revokedAt: null },
            { $set: { revokedAt: now } }
        )
        return INVALID_REFRESH_RESPONSE
    }

    if (storedToken.expiresAt.getTime() - now.getTime() < 1000) {
        return INVALID_REFRESH_RESPONSE
    }

    const nextJti = crypto.randomBytes(32).toString('hex')
    const access_token = await genneralAccessToken({
        id: currentUser._id.toString(),
        isAdmin: currentUser.isAdmin
    })
    const refresh_token = await genneralRefreshToken({
        id: currentUser._id.toString(),
        tokenType: 'refresh',
        jti: nextJti
    }, storedToken.expiresAt)
    const nextTokenHash = hashRefreshToken(refresh_token)
    const rotatedSession = await RefreshToken.findOneAndUpdate(
        {
            _id: storedToken._id,
            tokenHash,
            revokedAt: null,
            expiresAt: { $gt: now }
        },
        {
            $set: {
                tokenHash: nextTokenHash,
                jti: nextJti
            },
            $addToSet: {
                previousTokenHashes: tokenHash
            }
        },
        { new: true }
    )

    if (!rotatedSession) {
        const reusedSession = await RefreshToken.findOne({
            previousTokenHashes: tokenHash,
            revokedAt: null
        })
        if (reusedSession) {
            await RefreshToken.findOneAndUpdate(
                { _id: reusedSession._id, revokedAt: null },
                { $set: { revokedAt: new Date() } }
            )
        }
        return INVALID_REFRESH_RESPONSE
    }

    return {
        status: 'OK',
        message: 'SUCESS',
        access_token,
        refresh_token,
        refresh_token_expires_at: rotatedSession.expiresAt.getTime()
    }
}

const revokeRefreshTokenJwtService = async (token) => {
    if (!token) return

    const tokenHash = hashRefreshToken(token)
    await RefreshToken.findOneAndUpdate(
        {
            $or: [
                { tokenHash },
                { previousTokenHashes: tokenHash }
            ],
            revokedAt: null
        },
        { $set: { revokedAt: new Date() } }
    )
}

module.exports = {
    genneralAccessToken,
    genneralRefreshToken,
    refreshTokenJwtService,
    revokeRefreshTokenJwtService,
    hashRefreshToken,
    REFRESH_TOKEN_TTL_MS
}
