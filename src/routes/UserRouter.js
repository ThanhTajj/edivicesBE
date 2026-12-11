const express = require("express");
const router = express.Router()
const userController = require('../controllers/UserController');
const { authMiddleWare, authUserMiddleWare } = require("../middleware/authMiddleware");
const { requireTrustedOrigin } = require('../config/authSecurity')
const { loginRateLimiter } = require('../middleware/loginRateLimit')

router.post('/sign-up', requireTrustedOrigin, userController.createUser)
router.post('/sign-in', requireTrustedOrigin, loginRateLimiter, userController.loginUser)
router.post('/log-out', requireTrustedOrigin, userController.logoutUser)
router.put('/update-user/:id', authUserMiddleWare, userController.updateUser)
router.delete('/delete-user/:id', authMiddleWare, userController.deleteUser)
router.get('/getAll', authMiddleWare, userController.getAllUser)
router.get('/get-details/:id', authUserMiddleWare, userController.getDetailsUser)
router.post('/refresh-token', requireTrustedOrigin, userController.refreshToken)
router.post('/delete-many', authMiddleWare, userController.deleteMany)

module.exports = router