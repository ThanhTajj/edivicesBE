const Product = require("../models/ProductModel")
const ProductType = require('../models/ProductTypeModel')
const { escapeRegex } = require('../utils/productSearch')

const isManagedRatingPath = (path) =>
  ['ratedUsers', 'rating', 'ratingCount', 'ratingSum'].includes(path.split('.')[0])

const withoutManagedRatingFields = (data) => {
  const sanitized = {}

  for (const [key, value] of Object.entries(data || {})) {
    if (isManagedRatingPath(key)) {
      continue
    }

    if (key.startsWith('$') && value && typeof value === 'object' && !Array.isArray(value)) {
      const safeOperatorValues = {}

      for (const [path, updateValue] of Object.entries(value)) {
        if (
          isManagedRatingPath(path) ||
          (key === '$rename' &&
            typeof updateValue === 'string' &&
            isManagedRatingPath(updateValue))
        ) {
          continue
        }

        safeOperatorValues[path] = updateValue
      }

      if (Object.keys(safeOperatorValues).length > 0) {
        sanitized[key] = safeOperatorValues
      }
      continue
    }

    sanitized[key] = value
  }

  return sanitized
}

const normalizeType = (type) => {
  if (!type) return type

  const normalized = type
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase()

  return normalized.charAt(0).toUpperCase() + normalized.slice(1)
}

const createProduct = async (newProduct) => {
  try {
    const { name, discount, type } = newProduct
    const productData = withoutManagedRatingFields(newProduct)

    if (!name) {
      return {
        status: 'ERR',
        message: 'Name is required'
      }
    }

    const normalizedName = name.trim()

    const checkProduct = await Product.findOne({
      name: { $regex: `^${escapeRegex(normalizedName)}$`, $options: 'i' }
    })

    if (checkProduct) {
      return {
        status: 'ERR',
        message: 'Sản phẩm đã tồn tại'
      }
    }

    const normalizedType = normalizeType(type)

    let typeDoc = await ProductType.findOne({ type: normalizedType })

    if (!typeDoc) {
      typeDoc = await ProductType.create({ type: normalizedType })
    }

    const createdProduct = await Product.create({
      ...productData,
      name: normalizedName,
      type: typeDoc._id,
      discount: Number(discount)
    })

    return {
      status: 'OK',
      message: 'SUCCESS',
      data: createdProduct
    }

  } catch (error) {
    return {
      status: 'ERR',
      message: error.message
    }
  }
}

const updateProduct = async (id, data) => {
  try {
    const productData = withoutManagedRatingFields(data)
    const checkProduct = await Product.findById(id)
    if (!checkProduct) {
      return {
        status: 'ERR',
        message: 'The product is not defined'
      }
    }

    if (productData.type) {
      const isObjectId = /^[a-f\d]{24}$/i.test(String(productData.type))
      if (!isObjectId) {
        // type được gửi dưới dạng tên chuỗi, cần tra cứu hoặc tạo mới
        const normalizedType = normalizeType(productData.type)
        let typeDoc = await ProductType.findOne({ type: normalizedType })
        if (!typeDoc) {
          typeDoc = await ProductType.create({ type: normalizedType })
        }
        productData.type = typeDoc._id
      }
      // Nếu là ObjectId rồi thì giữ nguyên, không làm gì thêm
    }

    const updatedProduct = await Product.findByIdAndUpdate(
      id,
      productData,
      { new: true, runValidators: true }
    )

    return {
      status: 'OK',
      message: 'SUCCESS',
      data: updatedProduct
    }
  } catch (err) {
    throw err
  }
}

const deleteProduct = (id) => {
    return new Promise(async (resolve, reject) => {
        try {
            const checkProduct = await Product.findOne({
                _id: id
            })
            if (checkProduct === null) {
                resolve({
                    status: 'ERR',
                    message: 'The product is not defined'
                })
            }

            await Product.findByIdAndDelete(id)
            resolve({
                status: 'OK',
                message: 'Delete product success',
            })
        } catch (e) {
            reject(e)
        }
    })
}

const deleteManyProduct = (ids) => {
    return new Promise(async (resolve, reject) => {
        try {
            await Product.deleteMany({ _id: ids })
            resolve({
                status: 'OK',
                message: 'Delete product success',
            })
        } catch (e) {
            reject(e)
        }
    })
}

const getDetailsProduct = (id) => {
  return new Promise(async (resolve, reject) => {
    try {
      const product = await Product.findById(id)
        .populate('type', 'type iconUrl color')
        .populate('ratedUsers.user', 'name avatar')
      if (!product) {
        return resolve({
          status: 'ERR',
          message: 'The product is not defined'
        })
      }
      product.ratedUsers.sort(
        (a, b) =>
          new Date(b.updatedAt || b.createdAt) -
          new Date(a.updatedAt || a.createdAt)
      )
      resolve({
        status: 'OK',
        message: 'SUCCESS',
        data: product
      })
    } catch (e) {
      reject(e)
    }
  })
}

const getAllProduct = (limit, page, sort, filter, type) => {
  return new Promise(async (resolve, reject) => {
    try {
      const query = {}

      if (filter) {
        query.name = { $regex: escapeRegex(filter), $options: 'i' }
      }

      if (type) {
        const normalizedType = normalizeType(type)

        const typeDoc = await ProductType.findOne({
          type: normalizedType
        })

        if (typeDoc) {
          query.type = typeDoc._id
        }
      }

      let sortQuery = { createdAt: 1 }
      if (sort) {
        sortQuery = { [sort[1]]: sort[0] }
      }

      const totalProduct = await Product.countDocuments(query)

      const skip = page ? page * limit : 0

      const products = await Product.find(query)
        .populate('type', 'type iconUrl color')
        .limit(limit)
        .skip(skip)
        .sort(sortQuery)

      resolve({
        status: 'OK',
        message: 'Success',
        data: products,
        total: totalProduct,
        pageCurrent: page + 1,
        totalPage: limit ? Math.ceil(totalProduct / limit) : 1
      })
    } catch (e) {
      reject(e)
    }
  })
}

const getAllType = () => {
    return new Promise(async (resolve, reject) => {
        try {
            const allType = await ProductType.find()
              .select('type iconUrl color order')
              .sort({ order: 1, type: 1, _id: 1 })
              .collation({ locale: 'vi', strength: 1 })
            resolve({
                status: 'OK',
                message: 'Success',
                data: allType,
            })
        } catch (e) {
            reject(e)
        }
    })
}

const createProductType = async (data) => {
  try {
    const { type, iconUrl, color } = data
    const normalizedType = normalizeType(type)

    if (!normalizedType) {
      return {
        status: 'ERR',
        message: 'Tên loại sản phẩm là bắt buộc'
      }
    }

    const lastType = await ProductType.findOne().sort({ order: -1 })

    const newOrder = lastType ? lastType.order + 1 : 1

    const newType = await ProductType.create({
      type: normalizedType,
      iconUrl: iconUrl || '',
      color: color || '#f1f5f9',
      order: newOrder
    })

    return {
      status: 'OK',
      data: newType
    }
  } catch (e) {
    return {
      status: 'ERR',
      message: e.message
    }
  }
}

const getAllTypeProduct = async () => {
  try {
    const types = await ProductType.find()
      .sort({ order: 1, type: 1, _id: 1 })
      .collation({ locale: 'vi', strength: 1 })
    return {
      status: 'OK',
      data: types
    }
  } catch (e) {
    return {
      status: 'ERR',
      message: e.message
    }
  }
}

module.exports = {
    createProduct,
    updateProduct,
    getDetailsProduct,
    deleteProduct,
    getAllProduct,
    deleteManyProduct,
    getAllType,
    createProductType,
    getAllTypeProduct
}