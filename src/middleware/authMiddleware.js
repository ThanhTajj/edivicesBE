const jwt = require('jsonwebtoken')
const dotenv = require('dotenv')
dotenv.config()

const authMiddleWare = (req, res, next) => {
    const authHeader = req.headers.token
    if (typeof authHeader !== 'string') {
    return res.status(401).json({
        status: 'ERR',
        message: 'Token không tồn tại'
    })
    }
    const [scheme, token, ...extraParts] = authHeader.trim().split(/\s+/)
    if (scheme !== 'Bearer' || !token || extraParts.length) {
        return res.status(401).json({
            status: 'ERR',
            message: 'Token không hợp lệ'
        })
    }
    jwt.verify(token, process.env.ACCESS_TOKEN, function (err, user) {
        if (err) {
            return res.status(401).json({
                status: 'ERR',
                message: 'Token không hợp lệ'
            })
        }
        if (user?.isAdmin) {
            req.user = user
            next()
        } else {
            return res.status(403).json({
                status: 'ERR',
                message: 'Không có quyền truy cập'
            })
        }
    });
}

const authUserMiddleWare = (req, res, next) => {
    const authHeader = req.headers.token
    if (typeof authHeader !== 'string') {
        return res.status(401).json({
            status: 'ERR',
            message: 'Token không tồn tại'
        })
    }
    const [scheme, token, ...extraParts] = authHeader.trim().split(/\s+/)
    if (scheme !== 'Bearer' || !token || extraParts.length) {
        return res.status(401).json({
            status: 'ERR',
            message: 'Token không hợp lệ'
        })
    }
    const userId = req.params.id
    jwt.verify(token, process.env.ACCESS_TOKEN, function (err, user) {
        if (err) {
            return res.status(401).json({
                status: 'ERR',
                message: 'Token không hợp lệ'
            })
        }
        if (user?.isAdmin || user?.id === userId) {
            req.user = user
            next()
        } else {
            return res.status(403).json({
                status: 'ERR',
                message: 'Không có quyền truy cập'
            })
        }
    });
}

const authUser = (req, res, next) => {
    const authHeader = req.headers.token
    if (typeof authHeader !== 'string') {
    return res.status(401).json({
        status: 'ERR',
        message: 'Token không tồn tại'
    })
    }
    const [scheme, token, ...extraParts] = authHeader.trim().split(/\s+/)
    if (scheme !== 'Bearer' || !token || extraParts.length) {
        return res.status(401).json({
            status: 'ERR',
            message: 'Token không hợp lệ'
        })
    }
    jwt.verify(token, process.env.ACCESS_TOKEN, function (err, user) {
        if (err || !user?.id) {
            return res.status(401).json({
                status: 'ERR',
                message: 'Token không hợp lệ'
            })
        }
        req.user = user
        next()
    });
}

module.exports = {
    authMiddleWare,
    authUserMiddleWare,
    authUser
}

