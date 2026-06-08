import React, { useState, useEffect } from "react";
import axios from "axios";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
    faCheckCircle,
    faTimesCircle,
    faBell,
    faBellSlash,
    faBarcode,
    faBan,
    faDatabase,
    faExclamationTriangle,
    faUserCircle,
    faGlobe
} from "@fortawesome/free-solid-svg-icons";
import "../styles/Navbar.css";
import logo from "../assets/logo.png";

const Navbar = () => {
    const [currentTime, setCurrentTime] = useState(new Date());
    const [username, setUsername] = useState("");
    const [machineStatus, setMachineStatus] = useState({
        plc: 0,
        scanner: 0,
        alarm: 0,
        WEIGHING_CONVEYOR_EXIT_SENSOR_JAM_ERROR: 0,
    });
    const [isInternetOnline, setIsInternetOnline] = useState(navigator.onLine);

    useEffect(() => {
        const timer = setInterval(() => setCurrentTime(new Date()), 1000);

        const fetchStatus = async () => {
            try {
                const response = await fetch("http://localhost:5001/api/status/status-latest");
                const data = await response.json();
                if (data) {
                    setMachineStatus({
                        plc: data.plc ?? 0,
                        scanner: data.scanner ?? 0,
                        alarm: data.alarm ?? 0,
                        dws: data.dws ?? 0,
                    });
                }
            } catch (err) {
                console.error("Error fetching machine status:", err);
            }
        };

        const checkInternet = async () => {
            if (!navigator.onLine) {
                setIsInternetOnline(false);
                return;
            }
            try {
                await fetch("https://clients3.google.com/generate_204", {
                    method: "GET",
                    mode: "no-cors"
                });
                setIsInternetOnline(true);
            } catch {
                setIsInternetOnline(false);
            }
        };
        
        

        fetchStatus();
        const interval = setInterval(fetchStatus, 5000);
        checkInternet();
        const internetInterval = setInterval(checkInternet, 5000);

        const storedUsername = localStorage.getItem("username");
        if (storedUsername) setUsername(storedUsername);

        return () => {
            clearInterval(timer);
            clearInterval(interval);
            clearInterval(internetInterval);
        };
    }, []);



    

    const renderStatusIcon = (iconOk, iconFail, value) => (
        <FontAwesomeIcon
            icon={value === 0 ? iconOk : iconFail}
            className={value === 0 ? 'text-success' : 'text-danger'}
        />
    );

    return (
        <nav className="navbar navbar-dark bg-black px-3" style={{ minHeight: '50px', height: '10px', background: '#0d1117' }}>
             <div className="d-flex align-items-center">
    <img src={logo} alt="Company Logo" style={{ height: "28px", marginRight: "10px" }} />
    <span style={{ color: "orange", fontWeight: "bold", fontSize: "22px" }}>
        Mechatronics International
    </span>
</div>
            <div className="d-flex align-items-center">
                <div className="username">
                    <FontAwesomeIcon icon={faUserCircle} className="me-2" />
                    {username || "unknown user"}
                </div>
                <div className="mx-3">
                    <FontAwesomeIcon
                        icon={faGlobe}
                        className={isInternetOnline ? "text-success" : "text-danger"}
                        title="Internet Status"
                    />
                    <span className="ms-1 text-light">Internet</span>
                </div>
                {/* <div className="mx-3">
                    {renderStatusIcon(faCheckCircle, faTimesCircle, machineStatus.plc)}
                    <span className="ms-1 text-light">PLC</span>
                </div> */}
                {/* <div className="mx-3">
                    {renderStatusIcon(faBarcode, faBan, machineStatus.scanner)}
                    <span className="ms-1 text-light">Scanner</span>
                </div> */}
                {/* <div className="mx-3">
                    {renderStatusIcon(faBell, faBellSlash, machineStatus.alarm)}
                    <span className="ms-1 text-light">Alarm</span>
                </div> */}
                {/* <div className="mx-3">
                    {renderStatusIcon(faDatabase, faExclamationTriangle, machineStatus.dws)}
                    <span className="ms-1 text-light">DWS</span>
                </div> */}
                <div className="text-light ms-3">
                    {currentTime.toLocaleString('en-GB', {
                        day: '2-digit',
                        month: '2-digit',
                        year: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                        hour12: false
                    }).replace(/\//g, '-')}
                </div>
            </div>
        </nav>
    );
};

export default Navbar;
