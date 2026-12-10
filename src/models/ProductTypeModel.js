const mongoose = require('mongoose')

const productTypeSchema = new mongoose.Schema(
  {
    type: {
      type: String,
      required: true,
      unique: true,
      trim: true
    },
    order: {
      type: Number,
      default: 0
    },
    iconUrl: {
      type: String,
      default: ''
    },
    color: {
      type: String,
      default: '#f1f5f9',
      match: /^#[0-9A-Fa-f]{6}$/
    }
  },
  { timestamps: true }
)

module.exports = mongoose.model('ProductType', productTypeSchema)