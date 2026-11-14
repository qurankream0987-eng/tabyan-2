import { Outlet } from "react-router";
import AuthGate from "../AuthGate";

export default function SessionRoomLayout() {
  return (
    <AuthGate><div className="min-h-screen bg-night text-foreground flex flex-col" dir="rtl">
      <div className="flex-1 flex flex-col w-full max-w-5xl mx-auto px-4 py-4 sm:px-6">
        <Outlet />
      </div>
    </div></AuthGate>
  );
}
