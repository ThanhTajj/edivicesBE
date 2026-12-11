require('dotenv').config();

const express = require("express");
const dns = require('dns');
dns.setServers(['8.8.8.8']);
const mongoose = require("mongoose");
const routes = require('./routes');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const { getAllowedOrigins } = require('./config/authSecurity')

mongoose.set('strictQuery', false);
const app = express();
const port = process.env.PORT || 3001;

const allowedOrigins = getAllowedOrigins()
app.use(cors({
    origin: (origin, callback) => {
        if (!origin || !allowedOrigins.includes(origin)) {
            return callback(null, false)
        }
        return callback(null, origin)
    },
    credentials: true
}));

app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));
app.use(cookieParser());

routes(app);

const startServer = async () => {
    const mongoUri = process.env.MONGO_DB || process.env.Mongo_DB;
    if (!mongoUri || !mongoUri.trim()) {
        console.error('Missing required environment variable: MONGO_DB');
        process.exitCode = 1;
        return;
    }

    try {
        await mongoose.connect(mongoUri, { useNewUrlParser: true, useUnifiedTopology: true });
    } catch (error) {
        console.error('MongoDB connection failed; HTTP server was not started.');
        process.exitCode = 1;
        return;
    }

    console.log('Connect Db success!');
    app.listen(port, () => {
        console.log('Server is running on port:', port);
    });
};

if (require.main === module) {
    startServer();
}

module.exports = { app, startServer };
