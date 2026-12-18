import axios from "axios";

const api = axios.create({
    baseURL: import.meta.env.VITE_API_BASE_URL || "https://social-scheduler-backend-9o3r.onrender.com"
})

export default api;
