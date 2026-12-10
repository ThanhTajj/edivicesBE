const multer = require('multer')

const uploadIcon = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 2 * 1024 * 1024 // 2MB
  },
  fileFilter: (req, file, cb) => {
    const allowedTypes = [
      'image/png',
      'image/jpeg',
      'image/webp'
    ]

    if (!allowedTypes.includes(file.mimetype)) {
      return cb(new Error('Chỉ hỗ trợ PNG, JPG và WEBP'))
    }

    cb(null, true)
  }
})

module.exports = uploadIcon