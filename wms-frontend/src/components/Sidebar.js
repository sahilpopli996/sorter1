import React, { useState } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { useNavigate } from "react-router-dom";
import { faSignOutAlt } from "@fortawesome/free-solid-svg-icons";
import axios from "axios";
import {
    faWarehouse,
    faRobot,
    faChevronDown,
    faChevronRight,
    faSliders,
    faBox,
    faCog,
    faChartLine,
} from "@fortawesome/free-solid-svg-icons";

const Sidebar = ({ setActiveComponent }) => {
    const [isBinsOpen, setIsBinsOpen] = useState(false);

    const components = [
        { name: "Dashboard", icon: faChartLine },
        { name: "Parcels", icon: faBox },
        { name: "Calibration", icon: faSliders },
        { name: "Payload Status", icon: faChartLine },
        { name: "Alarms", icon: faRobot},
        // { name: "Alarm History", icon: faRobot},
        { name: "Bag Seal", icon: faRobot},
        { name: "Settings", icon: faCog},
        { name: "Bag Management", icon: faBox},
        { name: "Bag Layout", icon: faBox},
        { name: "Sort Events", icon: faBox},
        { name: "Configuration Settings", icon: faCog},
        { name: "Sorted Parcels", icon: faBox},
    ];

    const handleBinsClick = (e) => {
        e.stopPropagation();
        setIsBinsOpen(!isBinsOpen);
    };

    const navigate = useNavigate();

    const handleLogout = () => {
        axios.post('http://localhost:1880/login-code', {
            code: true
        }).then(() => {
            console.log("✅ Login code true sent to Node-RED");
        }).catch((err) => {
            console.error("❌ Failed to notify login code:", err.message);
        });
        localStorage.removeItem("token");
        localStorage.removeItem("username");
        navigate("/login");
    };

    return (
        <>
            <style>
                {`  
                    .sidebar-item {
                        font-size: 0.9rem;
                        cursor: pointer;
                        transition: all 0.2s ease;
                        border-radius: 4px;
                        padding: 8px 12px;
                        color: white !important;
                        display: flex;
                        align-items: center;
                        gap: 10px;
                    }
                    .sidebar-item:hover {
                        background-color: white !important;
                        color: black !important;
                    }
                    .sidebar-icon {
                        width: 20px;
                        text-align: center;
                    }
                    .sub-item {
                        padding-left: 2rem;
                        font-size: 0.85rem;
                    }
                    .dropdown-icon {
                        margin-left: auto;
                        transition: transform 0.2s ease;
                    }
                    .dropdown-icon.open {
                        transform: rotate(90deg);
                    }
                    .logout-button {
                        position: absolute;
                        bottom: 45px;
                        left: 10px;
                        width: 140px;
                        padding: 12px 12px;
                        background-color: #343a40;
                        color: white;
                        border: none;
                        border-radius: 4px;
                        font-size: 0.9rem;
                        display: flex;
                        align-items: center;
                        justify-content: center;
                        gap: 10px;
                        transition: all 0.3s ease;
                    }
                    .logout-button:hover {
                        background-color: white;
                        color: black;
                        transform: scale(1.05);
                        box-shadow: 0 0 8px rgba(255, 255, 255, 0.4);
                    }
                `}
            </style>
            <div className="d-flex flex-column flex-shrink-0 p-3 bg-black text-white" style={{ width: '200px', height: '100vh', position: 'relative' }}>
                <ul className="list-group list-group-flush">
                    {components.map((comp) => (
                        <React.Fragment key={comp.name}>
                            <li
                                className="list-group-item bg-transparent border-0 sidebar-item mb-2"
                                onClick={comp.subItems ? handleBinsClick : () => setActiveComponent(comp.name)}>
                                <span className="sidebar-icon">
                                    <FontAwesomeIcon icon={comp.icon} />
                                </span>
                                {comp.name}
                                {comp.subItems && (
                                    <span className="dropdown-icon">
                                        <FontAwesomeIcon 
                                            icon={isBinsOpen ? faChevronDown : faChevronRight} 
                                        />
                                    </span>
                                )}
                            </li>
                            {comp.subItems && isBinsOpen && (
                                <div className="sub-items">
                                    {comp.subItems.map((subItem) => (
                                        <li
                                            key={subItem.name}
                                            className="list-group-item bg-transparent border-0 sidebar-item sub-item"
                                            onClick={() => setActiveComponent(subItem.name)}>
                                            <span className="sidebar-icon">
                                                <FontAwesomeIcon icon={subItem.icon} />
                                            </span>
                                            {subItem.name}
                                        </li>
                                    ))}
                                </div>
                            )}
                        </React.Fragment>
                    ))}
                </ul>
                {/* 🚀 Classy Logout Button */}
                <button className="logout-button" onClick={handleLogout}>
                    <FontAwesomeIcon icon={faSignOutAlt} />
                    Logout
                </button>
            </div>
        </>
    );
};

export default Sidebar;
