const ProductService = require('../services/ProductService')
const Product = require('../models/ProductModel')
const ProductType = require('../models/ProductTypeModel')
const Setting = require('../models/SettingModel')
const Order = require('../models/OrderProduct')
const cloudinary = require('../config/cloudinary')
const { Readable } = require('stream')
const { isValidProductRating } = require('../utils/productRating')
const {
  DEFAULT_PRODUCT_LIMIT,
  DEFAULT_SEARCH_LIMIT,
  escapeRegex,
  parsePagination,
  validateKeyword
} = require('../utils/productSearch')

const getRatingStats = (ratedUsers) => {
  const ratings = ratedUsers
    .map((review) => review.rating)
    .filter(isValidProductRating)
  const ratingSum = ratings.reduce((sum, rating) => sum + rating, 0)
  const ratingCount = ratings.length

  return {
    ratingSum,
    ratingCount,
    rating: ratingCount ? ratingSum / ratingCount : 0
  }
}

const isReviewByUser = (review, userId) =>
  String(review.user?._id || review.user) === String(userId)

const uploadIconToCloudinary = (file) => {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder: 'edivices/product-types',
        resource_type: 'image'
      },
      (error, result) => {
        if (error) return reject(error)
        resolve(result)
      }
    )

    Readable.from(file.buffer).pipe(stream)
  })
}

const createProduct = async (req, res) => {
    try {
        const { name, image, type, countInStock, price, description, discount } = req.body
        if (
            !name ||
            !image ||
            !type ||
            countInStock === undefined ||
            price === undefined ||
            discount === undefined
        ) {
            return res.status(200).json({
                status: 'ERR',
                message: 'The input is required'
            })
        }
        const response = await ProductService.createProduct(req.body)
        return res.status(200).json(response)
    } catch (e) {
        return res.status(404).json({
            message: e
        })
    }
}

const updateProduct = async (req, res) => {
    try {
        const productId = req.params.id
        const data = req.body
        if (!productId) {
            return res.status(200).json({
                status: 'ERR',
                message: 'The productId is required'
            })
        }
        const response = await ProductService.updateProduct(productId, data)
        return res.status(200).json(response)
    } catch (e) {
        return res.status(404).json({
            message: e
        })
    }
}

const getDetailsProduct = async (req, res) => {
    try {
        const productId = req.params.id
        if (!productId) {
            return res.status(200).json({
                status: 'ERR',
                message: 'The productId is required'
            })
        }
        const response = await ProductService.getDetailsProduct(productId)
        return res.status(200).json(response)
    } catch (e) {
        return res.status(404).json({
            message: e
        })
    }
}

const deleteProduct = async (req, res) => {
    try {
        const productId = req.params.id
        if (!productId) {
            return res.status(200).json({
                status: 'ERR',
                message: 'The productId is required'
            })
        }
        const response = await ProductService.deleteProduct(productId)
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
        const response = await ProductService.deleteManyProduct(ids)
        return res.status(200).json(response)
    } catch (e) {
        return res.status(404).json({
            message: e
        })
    }
}

const getAllProduct = async (req, res) => {
    const { limit, page, sort, filter, type } = req.query || {}
    let keyword
    let pagination

    try {
        keyword = validateKeyword(filter)
        pagination = parsePagination(page, limit, DEFAULT_PRODUCT_LIMIT)

        if (sort !== undefined && typeof sort !== 'string') {
            throw new Error('sort must be a string')
        }

        if (type !== undefined && typeof type !== 'string') {
            throw new Error('type must be a string')
        }
    } catch (e) {
        return res.status(400).json({
            status: 'ERR',
            message: e.message
        })
    }

    try {
        const response = await ProductService.getAllProduct(
            pagination.limit,
            pagination.page,
            sort,
            keyword,
            type
        )
        return res.status(200).json(response)
    } catch (e) {
        return res.status(404).json({
            message: e
        })
    }
}

const getAllType = async (req, res) => {
    try {
        const response = await ProductService.getAllType()
        return res.status(200).json(response)
    } catch (e) {
        return res.status(404).json({
            message: e
        })
    }
}

const rateProduct = async (req, res) => {
  try {
    const userId = req.user?.id
    const productId = req.params.id
    const { rating, comment } = req.body || {}

    if (!userId) {
      return res.status(401).json({
        status: 'ERR',
        message: 'Authentication required'
      })
    }

    if (!isValidProductRating(rating)) {
      return res.status(400).json({
        status: 'ERR',
        message: 'Rating must be a number from 0.5 to 5 in 0.5 increments'
      })
    }

    if (comment != null && typeof comment !== 'string') {
      return res.status(400).json({
        status: 'ERR',
        message: 'Comment must be a string'
      })
    }

    // Kiểm tra user đã mua và nhận hàng chưa
    const deliveredOrder = await Order.findOne({
      user: userId,
      status: 'DELIVERED',
      'orderItems.product': productId
    })

    if (!deliveredOrder) {
      return res.json({
        status: 'ERR',
        message: 'Bạn cần mua và nhận hàng thành công để đánh giá sản phẩm này'
      })
    }

    const product = await Product.findById(productId)

    if (!product) {
      return res.status(404).json({
        status: 'ERR',
        message: 'Product not found'
      })
    }

    const existing = product.ratedUsers.find((review) => isReviewByUser(review, userId))

    if (existing) {
      existing.rating = rating
      existing.comment = comment ?? ''
      existing.updatedAt = new Date()
    } else {
      product.ratedUsers.push({
        user: userId,
        rating,
        comment: comment ?? ''
      })
    }

    const ratingStats = getRatingStats(product.ratedUsers)
    Object.assign(product, ratingStats)

    await Product.findByIdAndUpdate(
      productId,
      {
        $set: {
          ratedUsers: product.ratedUsers,
          ...ratingStats
        }
      },
      { new: true }
    )

    return res.json({
      status: 'OK',
      message: 'Rated successfully'
    })

  } catch (e) {
    return res.status(500).json({
      status: 'ERR',
      message: e.message
    })
  }
}

const searchProduct = async (req, res) => {
  const { keyword, page, limit } = req.query || {}
  let normalizedKeyword
  let pagination

  try {
    normalizedKeyword = validateKeyword(keyword, { required: true })
    pagination = parsePagination(page, limit, DEFAULT_SEARCH_LIMIT)
  } catch (e) {
    return res.status(400).json({ status: 'ERR', message: e.message })
  }

  try {
    const query = {
      name: { $regex: escapeRegex(normalizedKeyword), $options: 'i' }
    }

    const total = await Product.countDocuments(query)

    const products = await Product.find(query)
      .limit(pagination.limit)
      .skip(pagination.skip)

    res.json({
      status: 'OK',
      message: 'Success',
      data: products,
      total,
      pageCurrent: pagination.page + 1,
      totalPage: Math.ceil(total / pagination.limit)
    })
  } catch (e) {
    res.status(500).json({ status: 'ERR', message: e.message })
  }
}

const deleteReview = async (req,res)=>{
  try {
    const userId = req.user?.id
    const productId = req.params.id

    if (!userId) {
      return res.status(401).json({
        status: 'ERR',
        message: 'Authentication required'
      })
    }

    const product = await Product.findById(productId)

    if (!product) {
      return res.status(404).json({ status: 'ERR', message: 'Product not found' })
    }

    const index = product.ratedUsers.findIndex((review) => isReviewByUser(review, userId))

    if (index === -1) {
      return res.status(404).json({ status: 'ERR', message: 'Review not found' })
    }

    product.ratedUsers.splice(index, 1)
    const ratingStats = getRatingStats(product.ratedUsers)
    Object.assign(product, ratingStats)

    await Product.findByIdAndUpdate(
      productId,
      {
        $set: {
          ratedUsers: product.ratedUsers,
          ...ratingStats
        }
      },
      { new: true }
    )

    return res.json({ status: 'OK' })
  } catch (e) {
    return res.status(500).json({ status: 'ERR', message: e.message })
  }
}

const createProductType = async (req, res) => {
  try {
    const { type, color } = req.body

    if (!type || !type.trim()) {
      return res.status(400).json({
        status: 'ERR',
        message: 'Tên loại sản phẩm là bắt buộc'
      })
    }

    const validColor = /^#[0-9A-Fa-f]{6}$/

    if (color && !validColor.test(color)) {
      return res.status(400).json({
        status: 'ERR',
        message: 'Mã màu không hợp lệ'
      })
    }

    let iconUrl = ''

    if (req.file) {
      const uploaded = await uploadIconToCloudinary(req.file)
      iconUrl = uploaded.secure_url
    }

    const response = await ProductService.createProductType({
      type: type.trim(),
      color: color || '#f1f5f9',
      iconUrl
    })

    return res.status(200).json(response)
  } catch (e) {
    return res.status(500).json({
      status: 'ERR',
      message: e.message
    })
  }
}

const getAllTypeProduct = async (req, res) => {
  try {
    const { sort } = req.query

    let sortQuery = { order: 1 }

    switch (sort) {
      case 'manual':
        sortQuery = { order: 1, type: 1, _id: 1 }
        break
      case 'newest':
        sortQuery = { createdAt: -1 }
        break
      case 'oldest':
        sortQuery = { createdAt: 1 }
        break
      case 'az':
        sortQuery = { type: 1 }
        break
      case 'za':
        sortQuery = { type: -1 }
        break
      default:
        sortQuery = { order: 1, type: 1, _id: 1 }
    }

    const types = await ProductType.find()
      .sort(sortQuery)
      .collation({ locale: 'vi', strength: 1 })

    return res.json({
      status: 'OK',
      data: types
    })

  } catch (e) {
    return res.status(500).json({
      status: 'ERR',
      message: e.message
    })
  }
}

const updateProductType = async (req, res) => {
  try {
    const { id } = req.params
    const { type, color, order } = req.body

    const productType = await ProductType.findById(id)

    if (!productType) {
      return res.status(404).json({
        status: 'ERR',
        message: 'Không tìm thấy loại sản phẩm'
      })
    }

    const validColor = /^#[0-9A-Fa-f]{6}$/

    if (color !== undefined && !validColor.test(color)) {
      return res.status(400).json({
        status: 'ERR',
        message: 'Mã màu không hợp lệ'
      })
    }

    const updateData = {}

    if (type !== undefined) {
      if (!type.trim()) {
        return res.status(400).json({
          status: 'ERR',
          message: 'Tên loại sản phẩm không được để trống'
        })
      }

      updateData.type = type.trim()
    }

    if (color !== undefined) {
      updateData.color = color
    }

    if (order !== undefined) {
      if (!Number.isFinite(order)) {
        return res.status(400).json({
          status: 'ERR',
          message: 'Thứ tự phải là một số hợp lệ'
        })
      }

      updateData.order = order
    }

    if (req.file) {
      const uploaded = await uploadIconToCloudinary(req.file)
      updateData.iconUrl = uploaded.secure_url
    }

    const updated = await ProductType.findByIdAndUpdate(
      id,
      { $set: updateData },
      {
        new: true,
        runValidators: true
      }
    )

    if (!updated) {
      return res.status(404).json({
        status: 'ERR',
        message: 'Không tìm thấy loại sản phẩm'
      })
    }

    return res.json({
      status: 'OK',
      data: updated
    })
  } catch (e) {
    return res.status(500).json({
      status: 'ERR',
      message: e.message
    })
  }
}

const deleteProductType = async (req,res) => {
  const id = req.params.id

  await Product.deleteMany({ type: id })

  await ProductType.findByIdAndDelete(id)

  return res.json({
    status:"OK",
    message:"Delete success"
  })
}

const deleteManyType = async (req, res) => {
  try {
    const ids = req.body.ids
    if (!ids) {
      return res.status(200).json({
        status: 'ERR',
        message: 'The ids is required'
      })
    }

    await Product.deleteMany({ type: { $in: ids } })

    await ProductType.deleteMany({ _id: { $in: ids } })

    return res.json({
      status: "OK",
      message: "Delete success"
    })
  } catch (e) {
    return res.status(500).json({
      status: "ERR",
      message: e.message
    })
  }
}

const updateTypeSortSetting = async (req, res) => {
  try {
    const { value } = req.body

    await Setting.findOneAndUpdate(
      { key: 'typeSort' },
      { value },
      { upsert: true, new: true }
    )

    return res.json({ status: 'OK' })
  } catch (e) {
    return res.status(500).json({
      status: 'ERR',
      message: e.message
    })
  }
}

const getTypeSortSetting = async (req, res) => {
  try {
    const setting = await Setting.findOne({ key: 'typeSort' })

    return res.json({
      status: 'OK',
      value: setting?.value || 'manual'
    })
  } catch (e) {
    return res.status(500).json({
      status: 'ERR',
      message: e.message
    })
  }
}

module.exports = {
    createProduct,
    updateProduct,
    getDetailsProduct,
    deleteProduct,
    getAllProduct,
    deleteMany,
    getAllType,
    createProductType,
    rateProduct,
    searchProduct,
    deleteReview,
    getAllTypeProduct,
    deleteProductType,
    deleteManyType,
    updateProductType,
    updateTypeSortSetting,
    getTypeSortSetting
}


