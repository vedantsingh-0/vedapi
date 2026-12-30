import { useNavigate } from "react-router-dom";
import { useAuth } from "@/auth/useAuth";
import { Workspace } from "@/workspace/Workspace";
import { live } from "@/workspace/gateway";

export default function DashboardPage() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  if (!user) return null;
  return (
    <Workspace
      key={user.id}
      user={user}
      gateway={live}
      onExit={() => {
        void logout().finally(() =>
          navigate("/login?role=physiotherapist", { replace: true }),
        );
      }}
    />
  );
}
