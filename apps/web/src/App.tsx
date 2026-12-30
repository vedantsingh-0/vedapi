import { Routes, Route, Navigate } from "react-router-dom";
import AdminPage from "./pages/AdminPage";
import HomePage from "./pages/HomePage";
import LoginPage from "./pages/LoginPage";
import DashboardPage from "./pages/DashboardPage";
import PatientVisits from "./pages/PatientVisits";
import { ProtectedRoute } from "./components/ProtectedRoute";

function App() {
  return (
    <Routes>
      <Route path="/" element={<HomePage />} />
      <Route path="/receptionist" element={<AdminPage reception />} />
      <Route path="/staff" element={<AdminPage staff />} />
      <Route path="/admin" element={<AdminPage />} />
      <Route path="/login" element={<LoginPage />} />
      <Route path="/patient" element={<Navigate to="/visits" replace />} />
      <Route
        path="/patient/dashboard"
        element={<Navigate to="/visits" replace />}
      />
      <Route
        path="/visits"
        element={
          <ProtectedRoute role="PATIENT">
            <PatientVisits />
          </ProtectedRoute>
        }
      />
      <Route
        path="/dashboard"
        element={
          <ProtectedRoute role="PHYSIOTHERAPIST">
            <DashboardPage />
          </ProtectedRoute>
        }
      />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export default App;
