const jwt = require('jsonwebtoken')
const User = require('../models/UserModel')
const dotenv = require('dotenv')
dotenv.config()

const getAuthenticatedUser = async (req, res, next) => {
    const authHeader = req.headers.token
    if (typeof authHeader !== 'string') {
        res.status(401).json({
            status: 'ERR',
            message: 'Token không tồn tại'
        })
        return null
    }
    const [scheme, token, ...extraParts] = authHeader.trim().split(/\s+/)
    if (scheme !== 'Bearer' || !token || extraParts.length) {
        res.status(401).json({
            status: 'ERR',
            message: 'Token không hợp lệ'
        })
        return null
    }

    let claims
    try {
        claims = jwt.verify(token, process.env.ACCESS_TOKEN, { algorithms: ['HS256'] })
    } catch {
        res.status(401).json({
            status: 'ERR',
            message: 'Token không hợp lệ'
        })
        return null
    }

    if (!claims?.id) {
        res.status(401).json({
            status: 'ERR',
            message: 'Token không hợp lệ'
        })
        return null
    }

    try {
        const currentUser = await User.findById(claims.id)
        if (
            !currentUser
            || currentUser.isDisabled === true
            || currentUser.isActive === false
        ) {
            res.status(401).json({
                status: 'ERR',
                message: 'Token không hợp lệ'
            })
            return null
        }
        return {
            ...claims,
            id: currentUser._id.toString(),
            isAdmin: currentUser.isAdmin
        }
    } catch (error) {
        return next(error)
    }
}

const authMiddleWare = async (req, res, next) => {
    const user = await getAuthenticatedUser(req, res, next)
    if (!user) return
    if (user.isAdmin) {
        req.user = user
        return next()
    }
    return res.status(403).json({
        status: 'ERR',
        message: 'Không có quyền truy cập'
    })
}

const authUserMiddleWare = async (req, res, next) => {
    const user = await getAuthenticatedUser(req, res, next)
    if (!user) return
    if (user.isAdmin || user.id === req.params.id) {
        req.user = user
        return next()
    }
    return res.status(403).json({
        status: 'ERR',
        message: 'Không có quyền truy cập'
    })
}

const authUser = async (req, res, next) => {
    const user = await getAuthenticatedUser(req, res, next)
    if (!user) return
    req.user = user
    return next()
}

module.exports = {
    authMiddleWare,
    authUserMiddleWare,
    authUser
}

