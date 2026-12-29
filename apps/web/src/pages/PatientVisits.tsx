import { useNavigate } from "react-router-dom";
import { useAuth } from "@/auth/useAuth";
import { PatientPortal } from "@/patient/Portal";
import { patientAPI } from "@/patient/gateway";

export default function PatientVisits() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const exit = () => {
    void logout().finally(() =>
      navigate("/login?role=patient", { replace: true }),
    );
  };
  if (!user?.patient)
    return (
      <main className="p-8">
        <p>We couldn’t load your patient profile. Please sign in again.</p>
        <button className="underline" onClick={exit}>
          Sign out
        </button>
      </main>
    );
  return (
    <PatientPortal
      key={user.id}
      user={user}
      gateway={patientAPI}
      onExit={exit}
    />
  );
}
