const jwt = require('jsonwebtoken')
const crypto = require('crypto')
const RefreshToken = require('../models/RefreshTokenModel')
const { REFRESH_TOKEN_TTL_MS } = require('../config/authSecurity')
const dotenv = require('dotenv');
dotenv.config()

const ACCESS_TOKEN_EXPIRES_IN = '15m'
const REFRESH_TOKEN_EXPIRES_IN = '365d'

const genneralAccessToken = async (payload) => {
    const access_token = jwt.sign({
        ...payload
    }, process.env.ACCESS_TOKEN, { expiresIn: ACCESS_TOKEN_EXPIRES_IN })

    return access_token
}

const genneralRefreshToken = async (payload) => {
    const refresh_token = jwt.sign({
        ...payload
    }, process.env.REFRESH_TOKEN, { expiresIn: REFRESH_TOKEN_EXPIRES_IN })

    return refresh_token
}

const hashRefreshToken = (token) => crypto.createHash('sha256').update(token).digest('hex')

const refreshTokenJwtService = async (token) => {
    let user
    try {
        user = jwt.verify(token, process.env.REFRESH_TOKEN)
    } catch {
        return {
            status: 'ERR',
            message: 'Refresh token is invalid or expired'
        }
    }

    if (!user?.id || !user?.exp) {
        return {
            status: 'ERR',
            message: 'Refresh token is invalid or expired'
        }
    }

    const tokenHash = hashRefreshToken(token)
    let storedToken = await RefreshToken.findOne({ tokenHash })
    let upgradeLegacyCookie = false

    if (!storedToken && !user.jti) {
        storedToken = await RefreshToken.findOneAndUpdate(
            { tokenHash },
            {
                $setOnInsert: {
                    userId: user.id,
                    tokenHash,
                    expiresAt: new Date(user.exp * 1000)
                }
            },
            { new: true, upsert: true, setDefaultsOnInsert: true }
        )
        upgradeLegacyCookie = true
    }

    if (
        !storedToken
        || storedToken.revokedAt
        || storedToken.expiresAt <= new Date()
        || (user.jti && storedToken.jti !== user.jti)
    ) {
        return {
            status: 'ERR',
            message: 'Refresh token is invalid or expired'
        }
    }

    const access_token = await genneralAccessToken({
        id: user.id,
        isAdmin: user.isAdmin
    })
    return {
        status: 'OK',
        message: 'SUCESS',
        access_token,
        ...(upgradeLegacyCookie ? { upgrade_legacy_cookie: true } : {})
    }
}

const revokeRefreshTokenJwtService = async (token) => {
    if (!token) return

    const tokenHash = hashRefreshToken(token)
    const existingToken = await RefreshToken.findOne({ tokenHash })
    if (existingToken) {
        if (!existingToken.revokedAt) {
            existingToken.revokedAt = new Date()
            await existingToken.save()
        }
        return
    }

    let user
    try {
        user = jwt.verify(token, process.env.REFRESH_TOKEN)
    } catch {
        return
    }

    if (!user?.id || !user?.exp) return

    await RefreshToken.findOneAndUpdate(
        { tokenHash },
        {
            $setOnInsert: {
                userId: user.id,
                jti: user.jti,
                tokenHash,
                expiresAt: new Date(user.exp * 1000)
            },
            $set: { revokedAt: new Date() }
        },
        { new: true, upsert: true, setDefaultsOnInsert: true }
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
