'use client';

import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { SuperAdminPortal } from '@/components/SuperAdminPortal';

export default function AdminPortalPage() {
  const router = useRouter();

  return (
    <div className="flex h-screen flex-col bg-zinc-950 text-zinc-100">
      <div className="flex items-center justify-between border-b border-zinc-800/80 px-6 py-2.5">
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-400 hover:text-white"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>Back to Vinxa Workspace</span>
        </Link>
        <span className="text-[11px] text-zinc-500">VINXA • Super Admin</span>
      </div>
      <div className="flex-1 overflow-hidden">
        <SuperAdminPortal
          onOpenMeeting={(meetingId) => {
            router.push(`/?meetingId=${encodeURIComponent(meetingId)}`);
          }}
        />
      </div>
    </div>
  );
}
