import { useAuth } from '../context/AuthContext';
import KnowledgeManager from '../components/KnowledgeManager';
import { BookOpen } from 'lucide-react';

export default function Knowledge() {
  const { user } = useAuth();
  const canEdit = user?.role === 'admin' || user?.role === 'super_admin' || user?.role === 'sales_manager';

  return (
    <div className="min-w-0">
      <div className="mb-5 flex items-start gap-3">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-emerald-50 text-emerald-600">
          <BookOpen size={22} />
        </span>
        <div className="min-w-0">
          <h1 className="text-xl font-bold tracking-tight text-gray-900 sm:text-2xl">Knowledge Base</h1>
          <p className="mt-1 max-w-2xl text-sm text-gray-500">
            Everything your assistant is allowed to know: written facts plus files — PDFs, price lists, product
            photos, training videos and more. Add a short note with each file so the assistant describes it correctly.
          </p>
        </div>
      </div>
      <KnowledgeManager canEdit={canEdit} />
    </div>
  );
}
