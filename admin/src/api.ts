import axios from 'axios';

const envBase = (import.meta as any).env?.VITE_API_BASE;
const BASE = envBase || ((import.meta as any).env?.DEV ? '/api' : 'https://lead-platform-one.vercel.app/api');

export const api = axios.create({ baseURL: BASE });

export function setToken(t: string | null) {
  if (t) {
    localStorage.setItem('admin_token', t);
    api.defaults.headers.common['Authorization'] = `Bearer ${t}`;
  } else {
    localStorage.removeItem('admin_token');
    delete api.defaults.headers.common['Authorization'];
  }
}

const saved = localStorage.getItem('admin_token');
if (saved) api.defaults.headers.common['Authorization'] = `Bearer ${saved}`;

export function getToken() {
  return localStorage.getItem('admin_token');
}