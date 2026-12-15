import { Link } from 'react-router-dom';
import BotLogo from '../components/BotLogo';

export default function NotFound() {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-[#F0FDF9] px-4 py-12 text-center">
      <BotLogo size={72} className="drop-shadow-lg" />
      <p className="halo-display mt-6 text-5xl font-extrabold text-gray-950">404</p>
      <h1 className="halo-display mt-2 text-xl font-bold text-gray-900">This hello went nowhere</h1>
      <p className="mt-2 max-w-sm break-words text-sm leading-relaxed text-gray-500">
        The page you are looking for does not exist or may have moved.
      </p>
      <div className="mt-6 flex flex-wrap justify-center gap-2">
        <Link
          to="/"
          className="inline-flex h-11 items-center rounded-full bg-gradient-to-r from-emerald-600 to-emerald-800 px-6 text-sm font-bold text-white shadow-md shadow-emerald-500/25 hover:from-emerald-700 hover:to-emerald-900"
        >
          Go home
        </Link>
        <Link
          to="/login"
          className="inline-flex h-11 items-center rounded-full border border-emerald-200 bg-white px-6 text-sm font-bold text-emerald-700 hover:bg-emerald-50"
        >
          Sign in
        </Link>
      </div>
    </div>
  );
}
