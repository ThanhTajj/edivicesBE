const User = require("../models/UserModel")
const RefreshToken = require("../models/RefreshTokenModel")
const bcrypt = require("bcrypt")
const crypto = require("crypto")
const {
    genneralAccessToken,
    genneralRefreshToken,
    hashRefreshToken,
    REFRESH_TOKEN_TTL_MS
} = require("./JwtService")

const USER_PROFILE_FIELDS = ['name', 'email', 'phone', 'address', 'avatar', 'city']

const pickUserProfileFields = (data) => {
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
        return {}
    }

    return USER_PROFILE_FIELDS.reduce((profile, field) => {
        if (Object.prototype.hasOwnProperty.call(data, field)) {
            profile[field] = data[field]
        }
        return profile
    }, {})
}

const createUser = (newUser) => {
    return new Promise(async (resolve, reject) => {
        const { name, email, password, confirmPassword, phone } = newUser
        try {
            const checkUser = await User.findOne({ email: email })

            if (checkUser !== null) {
                return resolve({
                    status: 'ERR',
                    message: 'Email already exists'
                })
            }

            const hash = await bcrypt.hash(password, 10)

            const createdUser = await User.create({
                name,
                email,
                password: hash,
                phone
            })

            if (createdUser) {
                return resolve({
                    status: 'OK',
                    message: 'SUCCESS',
                    data: createdUser
                })
            }
        } catch (e) {
            reject(e)
        }
    })
}

const loginUser = (userLogin) => {
    return new Promise(async (resolve, reject) => {
        const { email, password } = userLogin
        try {
            const checkUser = await User.findOne({
                email: email
            }).select('+password')
            if (
                checkUser === null
                || checkUser.isDisabled === true
                || checkUser.isActive === false
            ) {
                return resolve({
                    status: 'ERR',
                    message: 'Email or password is incorrect'
                })
            }
            const comparePassword = await bcrypt.compare(password, checkUser.password)

            if (!comparePassword) {
                return resolve({
                    status: 'ERR',
                    message: 'Email or password is incorrect'
                })
            }
            const access_token = await genneralAccessToken({
                id: checkUser.id,
                isAdmin: checkUser.isAdmin
            })

            const jti = crypto.randomBytes(32).toString('hex')
            const refresh_token = await genneralRefreshToken({
                id: checkUser.id,
                tokenType: 'refresh',
                jti
            })
            await RefreshToken.create({
                userId: checkUser._id,
                jti,
                tokenHash: hashRefreshToken(refresh_token),
                expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_MS)
            })

            resolve({
                status: 'OK',
                message: 'SUCCESS',
                access_token,
                refresh_token
            })
        } catch (e) {
            reject(e)
        }
    })
}

const updateUser = (id, data) => {
    return new Promise(async (resolve, reject) => {
        try {
            const profileData = pickUserProfileFields(data)
            if (Object.keys(profileData).length === 0) {
                return resolve({
                    status: 'ERR',
                    message: 'No valid user profile fields provided'
                })
            }

            const checkUser = await User.findOne({
                _id: id
            })
            if (checkUser === null) {
                return resolve({
                    status: 'ERR',
                    message: 'The user is not defined'
                })
            }

            const updatedUser = await User.findByIdAndUpdate(
                id,
                profileData,
                { new: true }
            ).select('-password')
            resolve({
                status: 'OK',
                message: 'SUCCESS',
                data: updatedUser
            })
        } catch (e) {
            reject(e)
        }
    })
}

const deleteUser = (id) => {
    return new Promise(async (resolve, reject) => {
        try {
            const checkUser = await User.findOne({
                _id: id
            })
            if (checkUser === null) {
                await RefreshToken.updateMany(
                    { userId: id, revokedAt: null },
                    { $set: { revokedAt: new Date() } }
                )
                return resolve({
                    status: 'ERR',
                    message: 'The user is not defined'
                })
            }

            await RefreshToken.updateMany(
                { userId: id, revokedAt: null },
                { $set: { revokedAt: new Date() } }
            )
            await User.findByIdAndDelete(id)
            resolve({
                status: 'OK',
                message: 'Delete user success',
            })
        } catch (e) {
            reject(e)
        }
    })
}

const deleteManyUser = (ids) => {
    return new Promise(async (resolve, reject) => {
        try {
            await RefreshToken.updateMany(
                { userId: { $in: ids }, revokedAt: null },
                { $set: { revokedAt: new Date() } }
            )
            await User.deleteMany({ _id: ids })
            resolve({
                status: 'OK',
                message: 'Delete user success',
            })
        } catch (e) {
            reject(e)
        }
    })
}

const getAllUser = () => {
    return new Promise(async (resolve, reject) => {
        try {
            const allUser = await User.find()
                .select('-password')
                .sort({ createdAt: -1, updatedAt: -1 })
            resolve({
                status: 'OK',
                message: 'Success',
                data: allUser
            })
        } catch (e) {
            reject(e)
        }
    })
}

const getDetailsUser = (id) => {
    return new Promise(async (resolve, reject) => {
        try {
            const user = await User.findOne({
                _id: id
            }).select('-password')
            if (user === null) {
                resolve({
                    status: 'ERR',
                    message: 'The user is not defined'
                })
            }
            resolve({
                status: 'OK',
                message: 'SUCESS',
                data: user
            })
        } catch (e) {
            reject(e)
        }
    })
}

module.exports = {
    createUser,
    loginUser,
    updateUser,
    deleteUser,
    getAllUser,
    getDetailsUser,
    deleteManyUser,
    pickUserProfileFields
}