const mongoose = require('mongoose')
const removePassword = (doc, ret) => {
    delete ret.password
    return ret
}

const userSchema = new mongoose.Schema(
    {
        name: { type: String },
        email: { type: String, required: true, unique: true },
        password: { type: String, required: true, select: false },
        isAdmin: { type: Boolean, default: false, required: true },
        phone: { type: String },
        address: { type: String },
        avatar: { type: String },
        city: {type: String}
    },
    {
        timestamps: true,
        toJSON: { transform: removePassword },
        toObject: { transform: removePassword }
    }
);
const User = mongoose.model("User", userSchema);
module.exports = User;