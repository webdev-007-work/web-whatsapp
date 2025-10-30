import mongoose from 'mongoose'

const messageSchema = new mongoose.Schema({
    sender: String,
    receiver: String,
    timestamp: Date,
    message: Object
})

export default mongoose.model('Message', messageSchema)
