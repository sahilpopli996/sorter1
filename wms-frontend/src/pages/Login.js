import React, { useState, useEffect } from "react";
import axios from "axios";
import { useNavigate } from "react-router-dom";
import Lottie from "lottie-react";
import loadingAnimation from "../assets/loader.json"; // <-- your Lottie file path
import { sendSettingsToNodeRed } from "../utils/sendSettings";
import { Link } from "react-router-dom";
import "../styles/Login.css";

const Login = () => {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [countdown, setCountdown] = useState(20);
  const navigate = useNavigate();

  const [settings, setSettings] = useState({});

  const handleLogin = async (e) => {
    e.preventDefault();
    try {
      const res = await axios.post("http://localhost:5001/api/users/login", {
        username,
        password,
      });

      // store login data
      localStorage.setItem("token", res.data.token);
      localStorage.setItem("username", res.data.username);
      localStorage.setItem("role", res.data.role);
      localStorage.setItem("showCalibrationAlert", "true");

      // Show Lottie loader
      setIsLoading(true);
      let timer = 20;
      const interval = setInterval(() => {
        timer -= 1;
        setCountdown(timer);
      }, 1000);

      // After 20 seconds redirect
      setTimeout(() => {
        clearInterval(interval);
        navigate("/dashboard");
      }, 10000);

      // Notify Node-RED
      await axios
        .post("http://localhost:1880/login-code", { code: false })
        .then(() => console.log("✅ Login code sent to Node-RED"))
        .catch((err) => console.error("❌ Failed to notify login code:", err.message));
    } catch (err) {
      setError("Invalid username or password");
    }
  };

  useEffect(() => {
    const fetchAndSendSettings = async () => {
      try {
        const res = await axios.get("http://localhost:5001/api/settings/settings-data");
        const settings = res.data;
        setSettings(settings);
        await sendSettingsToNodeRed(settings);
      } catch (err) {
        console.error("❌ Failed to send settings on login:", err.message);
      }
    };
    fetchAndSendSettings();
  }, []);

  return (
    <div className="login-wrapper">
      {/* --- Login Form --- */}
      {!isLoading ? (
        <div className="login-box shadow-lg">
          <div className="text-center mb-4">
            <h1 className="wms-title">3D SORTER Portal</h1>
            <br />
            <h1 className="wms-title">{settings.centerName}</h1>
            <p className="wms-subtitle">Sign in to continue</p>
          </div>

          {error && <div className="alert alert-danger">{error}</div>}

          <form onSubmit={handleLogin}>
            <div className="mb-3">
              <label className="form-label fw-bold">Username</label>
              <input
                type="text"
                className="form-control form-control-lg"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Enter your username"
                required
              />
            </div>

            <div className="mb-3">
              <label className="form-label fw-bold">Password</label>
              <input
                type="password"
                className="form-control form-control-lg"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter your password"
                required
              />
            </div>

            <button type="submit" className="btn btn-primary w-100 btn-lg">
              Login
            </button>

            <div className="text-center mt-3">
              <p className="text-muted">
                Don't have an account?{" "}
                <Link to="/signup" className="text-primary fw-semibold">
                  Create one
                </Link>
              </p>
            </div>
          </form>
        </div>
      ) : (
        // --- Lottie Animation Overlay ---
        <div className="lottie-overlay">
          <div className="lottie-container">
            <Lottie animationData={loadingAnimation} loop={true} />
          </div>
        </div>
      )}
    </div>
  );
};

export default Login;
