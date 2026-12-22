import { getBusinessHours, requireOwnerPage } from "@/lib/tenant";
import { HorariosForm } from "@/components/painel/horarios/HorariosForm";
import { ScheduleSettingsForm } from "@/components/painel/horarios/ScheduleSettingsForm";
import { DEFAULT_SCHEDULING, type SchedulingSettings } from "@/lib/scheduling";

// Separação onboarding/painel: esta era uma tela de redirecionamento para o
// Passo 5 do onboarding (ver histórico do arquivo); agora é a tela real de
// edição — nunca redireciona para /onboarding.
// Restrita ao OWNER (JON-10): fora do escopo operacional/cardápio.
export default async function HorariosPage() {
  const { supabase, restaurant } = await requireOwnerPage();

  const businessHours = await getBusinessHours(supabase, restaurant.id);
  const { data: row, error } = await supabase.from("scheduling_settings").select("*").eq("restaurant_id", restaurant.id).maybeSingle();
  // Sem a migration de agendamento no banco, a seção não aparece.
  const scheduling: SchedulingSettings | null = error
    ? null
    : row
      ? {
          enabled: Boolean(row.enabled),
          slotMinutes: row.slot_minutes,
          capacity: row.capacity,
          minNoticeMinutes: row.min_notice_minutes,
          maxDaysAhead: row.max_days_ahead,
          kitchenLeadMinutes: row.kitchen_lead_minutes,
          closedDates: row.closed_dates ?? [],
        }
      : DEFAULT_SCHEDULING;

  return (
    <div className="mx-auto max-w-3xl space-y-6 px-6 py-8">
      <div>
        <h1 className="text-headline-lg text-graphite">Horários</h1>
        <p className="mt-0.5 text-body-md text-text-muted">Dias e horários em que sua loja aceita pedidos.</p>
      </div>

      <HorariosForm businessHours={businessHours} />

      {scheduling && <ScheduleSettingsForm initial={scheduling} pickupEnabled={restaurant.service_pickup} />}
    </div>
  );
}
