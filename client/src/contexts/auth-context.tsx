import { createContext, useContext, useState, useEffect } from "react";
import api from "@/lib/axios";

interface User {
  id: number;
  email: string;
  username: string;
  fullName?: string;
  isStakeholderOnly?: boolean;
}

interface AuthContextType {
  user: User | null;
  loading: boolean;
  login: (username: string, password: string) => Promise<void>;
  register: (userData: any) => Promise<void>;
  changePassword: (password: string) => Promise<void>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    checkAuth();
  }, []);

  const checkAuth = async () => {
    try {
      const response = await api.get("/me");
      setUser(response.data);
    } catch (error) {
      console.error("Auth check failed:", error);
      setUser(null);
    } finally {
      setLoading(false);
    }
  };

  const login = async (username: string, password: string) => {
    // Express backend expects email instead of username, but form sends username fields
    const response = await api.post("/login", { email: username, password });
    setUser(response.data);
  };

  const register = async (userData: any) => {
    // Map to Express register schema (email, password, confirmPassword, username, fullName)
    const payload = {
      email: userData.email || userData.username, // Assuming form has email now, or fallback
      username: userData.username,
      fullName: userData.fullName || userData.username,
      password: userData.password,
      confirmPassword: userData.password // Auto-confirm if form lacks it
    };
    const response = await api.post("/register", payload);
    setUser(response.data);
  };

  const changePassword = async (password: string) => {
    // Not implemented in express routes yet, but preserving interface
    await api.post("/change-password", { password });
  };

  const logout = async () => {
    try {
      await api.post("/logout");
    } catch (e) {
      console.error("Logout error", e);
    }
    setUser(null);
  };

  return (
    <AuthContext.Provider value={{ user, loading, login, register, changePassword, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}
