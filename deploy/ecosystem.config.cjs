"use strict";

const path = require("node:path");

const root = "C:\\HKC\\StreamConnect";
const appRoot = path.join(root, "app");
const configRoot = path.join(root, "config");
const logsRoot = path.join(root, "logs");

function service(name, workspace, envFile) {
    return {
        name,
        cwd: appRoot,
        script: path.join(
            appRoot,
            "apps",
            workspace,
            "dist",
            "index.js"
        ),
        interpreter: "node",
        node_args: [
            `--env-file=${path.join(configRoot, envFile)}`
        ],
        exec_mode: "fork",
        instances: 1,
        watch: false,
        autorestart: true,
        max_restarts: 10,
        min_uptime: "10s",
        restart_delay: 5000,
        out_file: path.join(logsRoot, `${name}-out.log`),
        error_file: path.join(logsRoot, `${name}-error.log`),
        time: true
    };
}

module.exports = {
    apps: [
        service(
            "hkc-streamconnect-gateway",
            "gateway",
            "gateway.env"
        ),
        service(
            "hkc-streamconnect-bridge",
            "bridge",
            "bridge.env"
        )
    ]
};