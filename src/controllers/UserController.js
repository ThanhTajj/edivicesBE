const UserService = require('../services/UserService')
const JwtService = require('../services/JwtService')
const {
    REFRESH_COOKIE_NAME,
    getRefreshCookieOptions
} = require('../config/authSecurity')

const setRefreshCookie = (res, token, maxAge) => {
    res.cookie(REFRESH_COOKIE_NAME, token, getRefreshCookieOptions(false, maxAge))
    res.clearCookie(REFRESH_COOKIE_NAME, {
        ...getRefreshCookieOptions(true),
        path: '/'
    })
}

const clearRefreshCookie = (res) => {
    res.clearCookie(REFRESH_COOKIE_NAME, getRefreshCookieOptions(true))
    res.clearCookie(REFRESH_COOKIE_NAME, {
        ...getRefreshCookieOptions(true),
        path: '/'
    })
}

const createUser = async (req, res) => {
    try {
        const { name, email, password, confirmPassword, phone } = req.body
        const reg = /^\w+([-+.']\w+)*@\w+([-.]\w+)*\.\w+([-.]\w+)*$/
        const isCheckEmail = reg.test(email)
        if (!email || !password || !confirmPassword) {
            return res.status(200).json({
                status: 'ERR',
                message: 'The input is required'
            })
        } else if (!isCheckEmail) {
            return res.status(200).json({
                status: 'ERR',
                message: 'Email is not valid'
            })
        } else if (password !== confirmPassword) {
            return res.status(200).json({
                status: 'ERR',
                message: 'The password is not equal confirmPassword'
            })
        }
        const createResponse = await UserService.createUser(req.body)
        if (createResponse.status === 'ERR') {
            return res.status(200).json(createResponse)
        }
        const response = await UserService.loginUser({
            email,
            password
        })
        const { refresh_token, ...newResponse } = response
        if (response.status === 'OK') setRefreshCookie(res, refresh_token)
        return res.status(200).json(newResponse)
    } catch {
        return res.status(500).json({
            status: 'ERR',
            message: 'Unable to create account'
        })
    }
}

const loginUser = async (req, res) => {
    try {
        const { email, password } = req.body
        const reg = /^\w+([-+.']\w+)*@\w+([-.]\w+)*\.\w+([-.]\w+)*$/
        const isCheckEmail = reg.test(email)
        if (!email || !password) {
            return res.status(200).json({
                status: 'ERR',
                message: 'The input is required'
            })
        } else if (!isCheckEmail) {
            return res.status(200).json({
                status: 'ERR',
                message: 'Email is not valid'
            })
        }
        const response = await UserService.loginUser(req.body)
        const { refresh_token, ...newReponse } = response
        if (response.status === 'OK') setRefreshCookie(res, refresh_token)
        return res.status(200).json(newReponse)
    } catch {
        return res.status(500).json({
            status: 'ERR',
            message: 'Unable to sign in'
        })
    }
}

const updateUser = async (req, res) => {
    try {
        const userId = req.params.id
        const data = UserService.pickUserProfileFields(req.body)
        if (!userId) {
            return res.status(200).json({
                status: 'ERR',
                message: 'The userId is required'
            })
        }
        const response = await UserService.updateUser(userId, data)
        return res.status(200).json(response)
    } catch (e) {
        return res.status(404).json({
            message: e
        })
    }
}

const deleteUser = async (req, res) => {
    try {
        const userId = req.params.id
        if (!userId) {
            return res.status(200).json({
                status: 'ERR',
                message: 'The userId is required'
            })
        }
        const response = await UserService.deleteUser(userId)
        return res.status(200).json(response)
    } catch (e) {
        return res.status(404).json({
            message: e
        })
    }
}

const deleteMany = async (req, res) => {
    try {
        const ids = req.body.ids
        if (!ids) {
            return res.status(200).json({
                status: 'ERR',
                message: 'The ids is required'
            })
        }
        const response = await UserService.deleteManyUser(ids)
        return res.status(200).json(response)
    } catch (e) {
        return res.status(404).json({
            message: e
        })
    }
}


const getAllUser = async (req, res) => {
    try {
        const response = await UserService.getAllUser()
        return res.status(200).json(response)
    } catch (e) {
        return res.status(404).json({
            message: e
        })
    }
}

const getDetailsUser = async (req, res) => {
    try {
        const userId = req.params.id
        if (!userId) {
            return res.status(200).json({
                status: 'ERR',
                message: 'The userId is required'
            })
        }
        const response = await UserService.getDetailsUser(userId)
        return res.status(200).json(response)
    } catch (e) {
        return res.status(404).json({
            message: e
        })
    }
}

const refreshToken = async (req, res) => {
    try {
        const token = req.cookies?.[REFRESH_COOKIE_NAME]
        if (!token) {
            clearRefreshCookie(res)
            return res.status(401).json({
                status: 'ERR',
                message: 'Refresh token is required'
            })
        }
        const response = await JwtService.refreshTokenJwtService(token)
        if (response.status !== 'OK') {
            clearRefreshCookie(res)
            return res.status(401).json(response)
        }
        const {
            refresh_token,
            refresh_token_expires_at,
            ...safeResponse
        } = response
        if (refresh_token) {
            setRefreshCookie(
                res,
                refresh_token,
                Math.max(0, refresh_token_expires_at - Date.now())
            )
        }
        return res.status(200).json(safeResponse)
    } catch (e) {
        return res.status(500).json({
            message: 'Unable to refresh session'
        })
    }
}


const logoutUser = async (req, res) => {
    try {
        await JwtService.revokeRefreshTokenJwtService(req.cookies?.[REFRESH_COOKIE_NAME])
        clearRefreshCookie(res)
        return res.status(200).json({
            status: 'OK',
            message: 'Logout successfully'
        })
    } catch (e) {
        clearRefreshCookie(res)
        return res.status(500).json({
            status: 'ERR',
            message: 'Unable to revoke refresh token'
        })
    }
}

module.exports = {
    createUser,
    loginUser,
    updateUser,
    deleteUser,
    getAllUser,
    getDetailsUser,
    refreshToken,
    logoutUser,
    deleteMany
}
