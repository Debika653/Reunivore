import { Navigate, useLocation } from 'react-router-dom';

export default function ProtectedRoute({ user, children }) {
  const { pathname, search, hash } = useLocation();
  return user ? children : <Navigate to="/signin" state={{ from: `${pathname}${search}${hash}` }} replace />;
}
