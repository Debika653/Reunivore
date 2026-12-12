import { Navigate, useLocation } from 'react-router-dom';

export default function AdminRoute({ user, children }) {
  const { pathname, search, hash } = useLocation();
  if (!user) return <Navigate to="/signin" state={{ from: `${pathname}${search}${hash}` }} replace />;
  return user.role === 'admin' ? children : <Navigate to="/dashboard" replace />;
}
