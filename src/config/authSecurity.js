const REFRESH_COOKIE_NAME = 'refresh_token'
const REFRESH_COOKIE_PATH = '/api/user'
const REFRESH_TOKEN_TTL_MS = 365 * 24 * 60 * 60 * 1000
const DEFAULT_FRONTEND_ORIGINS = [
    'http://localhost:3000',
    'http://127.0.0.1:3000'
]

const getAllowedOrigins = () => {
    const configuredOrigins = process.env.FRONTEND_ORIGIN
    if (!configuredOrigins) {
        return DEFAULT_FRONTEND_ORIGINS
    }

    return configuredOrigins
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean)
}

const getRefreshCookieOptions = (clear = false, maxAge = REFRESH_TOKEN_TTL_MS) => {
    const sameSite = (process.env.REFRESH_COOKIE_SAME_SITE
        || (process.env.NODE_ENV === 'production' ? 'none' : 'lax')).toLowerCase()
    if (!['strict', 'lax', 'none'].includes(sameSite)) {
        throw new Error('REFRESH_COOKIE_SAME_SITE must be strict, lax, or none')
    }

    return {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production' || sameSite === 'none',
        sameSite,
        path: REFRESH_COOKIE_PATH,
        ...(clear ? {} : { maxAge })
    }
}

const requireTrustedOrigin = (req, res, next) => {
    const requestOrigin = req.get('origin')
    let origin = requestOrigin

    if (!origin) {
        const referer = req.get('referer')
        if (referer) {
            try {
                origin = new URL(referer).origin
            } catch {
                origin = null
            }
        }
    }

    if (!origin || !getAllowedOrigins().includes(origin)) {
        return res.status(403).json({
            status: 'ERR',
            message: 'Request origin is not allowed'
        })
    }

    return next()
}

module.exports = {
    REFRESH_COOKIE_NAME,
    REFRESH_COOKIE_PATH,
    REFRESH_TOKEN_TTL_MS,
    getAllowedOrigins,
    getRefreshCookieOptions,
    requireTrustedOrigin
}
