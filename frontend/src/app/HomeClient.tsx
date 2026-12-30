"use client";

import { useState, useRef, useEffect, useMemo } from "react";
import Image from "next/image";
import Link from "next/link";
import { Database } from '@/types/database.types';
import { createWholeVehicleBooking, searchSchedules, getTodaySchedules, TodayScheduleItem } from "./actions";
import { createClient } from "@/utils/supabase/client";
import { useAutoAnimate } from '@formkit/auto-animate/react';
import BroadcastAlertBanner, { BroadcastNotificationItem } from "@/components/common/BroadcastAlertBanner";
import { DEFAULT_PLATFORM_SETTINGS, PlatformSettings } from "@/lib/platformSettingsShared";
import { usePlatformSettings } from "@/hooks/usePlatformSettings";
import { resolveStaticImage } from "@/lib/staticAssets";
import { getVehicleImages } from "@/lib/vehicleImages";
import { sortSchedulesByRealtime } from "@/lib/scheduleSorting";
import {
  formatAdvanceBookingButtonLabel,
  isWithinAdvanceBookingWindow,
  normalizeAdvanceBookingDays,
} from "@/lib/advanceBooking";
import { groupStopsIntoTimedSegments, hasStopTime } from "@/lib/routeStops";
import SeatSelectionModal, { SeatModalSchedule } from "@/components/booking/SeatSelectionModal";
import SearchableLocationSelect from "@/components/common/SearchableLocationSelect";
import VehicleGalleryModal from "@/components/common/VehicleGalleryModal";
import AdBanner from "@/components/common/AdBanner";
import { formatSeatNumbers } from "@/lib/busSeatLayout";
import { normalizeIndianPhoneNumber } from "@/utils/phone";

type Location = Omit<Database['public']['Tables']['locations']['Row'], 'created_by'>;
type Vehicle = Database['public']['Tables']['vehicles']['Row'];
type PublicFaq = {
  id: string;
  question: string;
  answer: string;
  display_order: number;
};

interface HomeClientProps {
  locations: Location[];
  vehicles: Vehicle[];
  initialBroadcasts?: BroadcastNotificationItem[];
  initialFaqs?: PublicFaq[];
  initialUser?: { id: string; email?: string } | null;
  initialTodaySchedules?: TodayScheduleItem[];
  initialReservedVehicleIds?: string[];
  initialReservationsByDate?: Record<string, string[]>;
  initialTab?: 'book' | 'track';
  initialPlatformSettings?: PlatformSettings;
  initialTodayDate?: string;
  initialNowMs?: number;
}

type BookingResult = {
  success: boolean;
  error?: string;
  reservedConflict?: boolean;
  booking_reference?: string;
  operator_whatsapp?: string;
  vehicle_names?: string;
  contact_phone?: string;
  seat_numbers?: number[];
  message?: string;
};

export default function HomeClient({
  locations,
  vehicles,
  initialBroadcasts = [],
  initialFaqs = [],
  initialUser = null,
  initialTodaySchedules = [],
  initialReservedVehicleIds = [],
  initialReservationsByDate,
  initialTab = 'book',
  initialPlatformSettings = DEFAULT_PLATFORM_SETTINGS,
  initialTodayDate,
  initialNowMs
}: HomeClientProps) {
  const platformSettings = usePlatformSettings(initialPlatformSettings);
  const [nowMs, setNowMs] = useState<number>(() => initialNowMs ?? 0);
  const [currentUser, setCurrentUser] = useState<{ id: string; email?: string } | null>(initialUser || null);
  const [todaySchedules, setTodaySchedules] = useState<TodayScheduleItem[]>(initialTodaySchedules || []);
  const [trackLoading, setTrackLoading] = useState(false);
  const [trackDayOffset, setTrackDayOffset] = useState<0 | 1 | 2>(0);
  const [trackPickupId, setTrackPickupId] = useState('');
  const [trackDestinationId, setTrackDestinationId] = useState('');
  const [heroTab, setHeroTab] = useState<'book' | 'track'>(initialTab);
  const currentUserRef = useRef<{ id: string; email?: string } | null>(initialUser || null);

  const trackDays = useMemo(() => {
    const baseStr =
      initialTodayDate ||
      new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Kolkata',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(new Date());
    const [y, m, d] = baseStr.split('-').map(Number);
    const makeDay = (offset: 0 | 1 | 2, label: string, emptyLabel: string) => {
      const utc = new Date(Date.UTC(y, m - 1, d + offset));
      const dateStr = `${utc.getUTCFullYear()}-${String(utc.getUTCMonth() + 1).padStart(2, '0')}-${String(utc.getUTCDate()).padStart(2, '0')}`;
      const shortDate = utc.toLocaleDateString('en-IN', {
        day: 'numeric',
        month: 'short',
        timeZone: 'UTC',
      });
      return { offset, label, emptyLabel, dateStr, shortDate };
    };
    return [
      makeDay(0, 'Today', 'Today'),
      makeDay(1, 'Tomorrow', 'Tomorrow'),
      makeDay(2, 'Day After', 'Day After Tomorrow'),
    ];
  }, [initialTodayDate]);

  const selectedTrackDay = trackDays[trackDayOffset] || trackDays[0];

  const sortedVehicles = useMemo(() => {
    return [...(vehicles || [])].sort((a, b) =>
      (a.name || '').localeCompare(b.name || '', undefined, { numeric: true, sensitivity: 'base' })
    );
  }, [vehicles]);

  const orderedTodaySchedules = useMemo(() => {
    if (!nowMs) return todaySchedules;
    return sortSchedulesByRealtime(todaySchedules, nowMs);
  }, [todaySchedules, nowMs]);

  const getScheduleIstDateStr = (departureTime: string): string => {
    const dt = new Date(departureTime);
    if (isNaN(dt.getTime())) return trackDays[0].dateStr;
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(dt);
  };

  const schedulesByDay = useMemo(() => {
    const buckets: Record<0 | 1 | 2, TodayScheduleItem[]> = { 0: [], 1: [], 2: [] };
    const todayStr = trackDays[0].dateStr;
    const tomorrowStr = trackDays[1].dateStr;
    const dayAfterStr = trackDays[2].dateStr;

    for (const schedule of orderedTodaySchedules) {
      if (schedule.status === 'paused' || schedule.status === 'cancelled') continue;
      const schedDate = getScheduleIstDateStr(schedule.departure_time);
      const isActiveAnywhere =
        schedule.status === 'in_transit' ||
        schedule.status === 'boarding';

      if (schedDate === tomorrowStr) {
        buckets[1].push(schedule);
      } else if (schedDate === dayAfterStr) {
        buckets[2].push(schedule);
      } else if (schedDate === todayStr || isActiveAnywhere) {
        buckets[0].push(schedule);
      }
    }
    return buckets;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderedTodaySchedules, trackDays]);

  const activeDaySchedules = useMemo(
    () => schedulesByDay[trackDayOffset] || [],
    [schedulesByDay, trackDayOffset]
  );

  const locationNameById = useMemo(() => {
    const map = new Map<string, string>();
    (locations || []).forEach((loc) => {
      map.set(loc.id, (loc.name || '').trim().toLowerCase());
    });
    return map;
  }, [locations]);

  const hasTrackFilter = Boolean(trackPickupId || trackDestinationId);

  const filteredTodaySchedules = useMemo(() => {
    if (!trackPickupId && !trackDestinationId) return activeDaySchedules;

    const pickupName = trackPickupId ? locationNameById.get(trackPickupId) || '' : '';
    const destName = trackDestinationId ? locationNameById.get(trackDestinationId) || '' : '';

    return activeDaySchedules.filter((schedule) => {
      const origin = schedule.routes?.origin;
      const dest = schedule.routes?.destination;
      const stops = [...(schedule.routes?.route_stops || [])].sort(
        (a, b) => a.stop_order - b.stop_order
      );

      const orderedStops: Array<{ id: string | null; name: string; order: number }> = [];
      if (origin?.name || origin?.id) {
        orderedStops.push({
          id: origin?.id ?? null,
          name: (origin?.name || '').trim().toLowerCase(),
          order: 0,
        });
      }
      stops.forEach((s) => {
        const name = (s.location?.name || s.custom_name || '').trim().toLowerCase();
        const id = s.location_id ?? s.location?.id ?? null;
        if (id || name) {
          orderedStops.push({ id, name, order: s.stop_order });
        }
      });
      if (dest?.name || dest?.id) {
        orderedStops.push({
          id: dest?.id ?? null,
          name: (dest?.name || '').trim().toLowerCase(),
          order: 999999,
        });
      }

      const findOrder = (targetId: string, targetName: string) => {
        const match = orderedStops.find(
          (st) =>
            (st.id && st.id === targetId) ||
            (targetName && st.name && st.name === targetName)
        );
        return match ? match.order : -1;
      };

      const pickupOrder = trackPickupId ? findOrder(trackPickupId, pickupName) : -1;
      const destOrder = trackDestinationId ? findOrder(trackDestinationId, destName) : -1;

      if (trackPickupId && trackDestinationId) {
        return pickupOrder !== -1 && destOrder !== -1 && pickupOrder < destOrder;
      }
      if (trackPickupId) {
        return pickupOrder !== -1;
      }
      return destOrder !== -1;
    });
  }, [activeDaySchedules, trackPickupId, trackDestinationId, locationNameById]);

  const switchHeroTab = (tab: 'book' | 'track') => {
    setHeroTab(tab);
    if (tab === 'track' && currentUserRef.current && (!todaySchedules || todaySchedules.length === 0)) {
      refreshTodaySchedules();
    }
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      if (tab === 'track') {
        url.searchParams.set('tab', 'track');
      } else {
        url.searchParams.delete('tab');
      }
      window.history.replaceState(null, '', url.pathname + url.search);
    }
  };

  const [selectedBuses, setSelectedBuses] = useState<string[]>([]);
  const [selectedOccasion, setSelectedOccasion] = useState<string>('');

  const [ticketResult, setTicketResult] = useState<BookingResult | null>(null);
  const [seatModalSchedule, setSeatModalSchedule] = useState<SeatModalSchedule | null>(null);
  const [busGallery, setBusGallery] = useState<{
    name: string;
    registrationNumber?: string | null;
    seats?: number | null;
    features?: string | null;
    images: string[];
    initialIndex: number;
  } | null>(null);
  const [cardImageIndexes, setCardImageIndexes] = useState<Record<string, number>>({});

  const [searchStep, setSearchStep] = useState<0 | 1>(0);
  
  type AvailableSchedule = {
    id: string;
    departure_time: string;
    arrival_time: string;
    total_seats: number;
    available_seats: number;
    base_fare: number | null;
    station_times?: Array<{ name: string; stop_order?: number; time?: string | null }> | null;
    is_bookable_for_route?: boolean;
    untimed_booking_stops?: string[];
    booking_restriction_message?: string | null;
    vehicles: {
      id?: string;
      name: string;
      registration_number: string | null;
      image_url?: string | null;
      image_urls?: string[] | null;
      is_ac?: boolean;
      seat_booking_enabled?: boolean;
      advance_booking_days?: number | null;
    } | null;
  };

  const [availableSchedules, setAvailableSchedules] = useState<AvailableSchedule[]>([]);
  const orderedAvailableSchedules = useMemo(() => {
    if (!nowMs) return availableSchedules;
    return sortSchedulesByRealtime(availableSchedules, nowMs);
  }, [availableSchedules, nowMs]);
  const [searchLoading, setSearchLoading] = useState(false);
  
  const getTodayIstString = () =>
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());

  const todayDate = initialTodayDate || getTodayIstString();

  const [searchParams, setSearchParams] = useState({
    seats: '1',
    travelDate: todayDate,
    pickupId: '',
    destinationId: '',
  });
  const [expandedTrackStops, setExpandedTrackStops] = useState<Record<string, boolean>>({});
  const [pickupId, setPickupId] = useState('');
  const [destinationId, setDestinationId] = useState('');
  const [locationError, setLocationError] = useState<{ pickup?: boolean; destination?: boolean; message?: string } | null>(null);

  const [busLoading, setBusLoading] = useState(false);
  const [busResult, setBusResult] = useState<BookingResult | null>(null);
  const [charterPhoneModalOpen, setCharterPhoneModalOpen] = useState(false);
  const [charterPhone, setCharterPhone] = useState('');
  const [charterPhoneError, setCharterPhoneError] = useState<string | null>(null);
  const [wholeBusTravelDate, setWholeBusTravelDate] = useState<string>(todayDate);
  const [reservationsByDate, setReservationsByDate] = useState<Record<string, string[]>>(() => {
    if (initialReservationsByDate) return initialReservationsByDate;
    return initialReservedVehicleIds.length > 0 ? { [todayDate]: initialReservedVehicleIds } : {};
  });
  const [availabilityLoading, setAvailabilityLoading] = useState(false);
  const [availabilityWarning, setAvailabilityWarning] = useState<string | null>(null);
  const availabilityReqRef = useRef(0);
  const lastReservationsSyncRef = useRef<number>(initialNowMs ?? 0);
  const reservedBusSet = useMemo(
    () => new Set(reservationsByDate[wholeBusTravelDate] || []),
    [reservationsByDate, wholeBusTravelDate]
  );

  const busesRef = useRef<HTMLElement | null>(null);
  const wholeBusFormRef = useRef<HTMLFormElement | null>(null);
  const wholeBusFormCardRef = useRef<HTMLDivElement | null>(null);
  const heroCardRef = useRef<HTMLDivElement | null>(null);
  const searchInFlightRef = useRef(false);
  const busInFlightRef = useRef(false);
  const [parent] = useAutoAnimate();

  useEffect(() => {
    currentUserRef.current = currentUser;
  }, [currentUser]);

  useEffect(() => {
    const supabase = createClient();

    const syncClock = setTimeout(() => setNowMs(Date.now()), 0);
    const clockTick = setInterval(() => setNowMs(Date.now()), 30000);

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'INITIAL_SESSION') return;

      const u = session?.user;
      if (u) {
        const loggedUser = { id: u.id, email: u.email };
        setCurrentUser(loggedUser);
        currentUserRef.current = loggedUser;
        getTodaySchedules(true).then((res) => {
          if (res.success && res.schedules) {
            setTodaySchedules(res.schedules);
          }
        });
      } else {
        setCurrentUser(null);
        currentUserRef.current = null;
        setTodaySchedules([]);
      }
    });

    return () => {
      clearTimeout(syncClock);
      clearInterval(clockTick);
      subscription.unsubscribe();
    };
  }, []);

  // Only open the live schedules & telemetry Realtime channel when the user activates Track Bus Live
  useEffect(() => {
    if (heroTab !== 'track') return;
    const supabase = createClient();

    const syncFreshSchedules = () => {
      if (currentUserRef.current) {
        getTodaySchedules(true).then((res) => {
          if (res.success && res.schedules) {
            setTodaySchedules(res.schedules);
          }
        });
      }
    };

    const schedulesChannel = supabase
      .channel('home-today-schedules')
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'schedules'
        },
        syncFreshSchedules
      )
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'trip_locations'
        },
        syncFreshSchedules
      )
      .subscribe();

    return () => {
      supabase.removeChannel(schedulesChannel);
    };
  }, [heroTab]);

  // Live Realtime updates for per-bus seat booking toggle while customer views search results
  useEffect(() => {
    if (searchStep !== 1) return;
    const supabase = createClient();

    const vehiclesChannel = supabase
      .channel('home-search-vehicles')
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'vehicles' },
        (payload) => {
          const updated = payload.new as {
            id?: string;
            seat_booking_enabled?: boolean;
            advance_booking_days?: number | null;
          };
          if (!updated?.id) return;
          const hasToggle = typeof updated.seat_booking_enabled === 'boolean';
          const hasAdvance = 'advance_booking_days' in updated;
          if (!hasToggle && !hasAdvance) return;
          setAvailableSchedules((prev) =>
            prev.map((s) =>
              s.vehicles && s.vehicles.id === updated.id
                ? {
                    ...s,
                    vehicles: {
                      ...s.vehicles,
                      ...(hasToggle ? { seat_booking_enabled: updated.seat_booking_enabled } : {}),
                      ...(hasAdvance
                        ? {
                            advance_booking_days: normalizeAdvanceBookingDays(
                              updated.advance_booking_days
                            ),
                          }
                        : {}),
                    },
                  }
                : s
            )
          );
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(vehiclesChannel);
    };
  }, [searchStep]);

  const refreshTodaySchedules = async () => {
    setTrackLoading(true);
    try {
      const res = await getTodaySchedules(true);
      if (res.success && res.schedules) {
        setTodaySchedules(res.schedules);
      }
    } catch (err) {
      console.error('Failed to refresh today schedules:', err);
    } finally {
      setTrackLoading(false);
    }
  };

  const handleHeroTrackCta = () => {
    switchHeroTab('track');
    if (typeof window !== 'undefined' && window.innerWidth < 1024 && heroCardRef.current) {
      heroCardRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const syncUpcomingReservations = async (force = false) => {
    const now = Date.now();
    // Skip redundant network requests when our in-memory map was synced within 30s
    if (!force && now - lastReservationsSyncRef.current < 30_000) {
      return;
    }

    const reqId = ++availabilityReqRef.current;
    try {
      const supabase = createClient();
      const { data, error } = await supabase.rpc('get_upcoming_reserved_whole_vehicles', {
        p_from_date: todayDate,
      });
      if (reqId !== availabilityReqRef.current) return;
      if (error || !Array.isArray(data)) {
        return;
      }

      const nextMap: Record<string, string[]> = {};
      for (const row of data) {
        if (!row.travel_date || !row.vehicle_id) continue;
        if (!nextMap[row.travel_date]) {
          nextMap[row.travel_date] = [];
        }
        if (!nextMap[row.travel_date].includes(row.vehicle_id)) {
          nextMap[row.travel_date].push(row.vehicle_id);
        }
      }

      lastReservationsSyncRef.current = now;
      setReservationsByDate(nextMap);
      setAvailabilityWarning(null);

      const currentReserved = new Set(nextMap[wholeBusTravelDate] || []);
      if (currentReserved.size > 0) {
        setSelectedBuses((prev) => prev.filter((id) => !currentReserved.has(id)));
      }
    } catch {
      // Keep the already-loaded reservation map intact; booking RPC still enforces conflicts
    } finally {
      if (reqId === availabilityReqRef.current) {
        setAvailabilityLoading(false);
      }
    }
  };

  const handleWholeBusDateChange = (nextDate: string) => {
    setWholeBusTravelDate(nextDate);
    setBusResult(null);
    setAvailabilityWarning(null);
    // Instant 0ms update from preloaded map
    const reservedForDate = new Set(reservationsByDate[nextDate] || []);
    if (reservedForDate.size > 0) {
      setSelectedBuses((prev) => prev.filter((id) => !reservedForDate.has(id)));
    }
    // Silent background sync directly with Supabase (only if stale > 30s)
    void syncUpcomingReservations(false);
  };

  const toggleBusSelection = (busId: string) => {
    if (
      !platformSettings.whole_bus_booking_enabled ||
      busInFlightRef.current ||
      availabilityLoading ||
      reservedBusSet.has(busId)
    ) {
      return;
    }

    setSelectedBuses((prev) =>
      prev.includes(busId)
        ? prev.filter((id) => id !== busId)
        : [...prev, busId]
    );
  };

  const scrollToBuses = () => {
    if (busesRef.current) {
      const y = busesRef.current.getBoundingClientRect().top + window.pageYOffset - 80;
      window.scrollTo({ top: y, behavior: "smooth" });
    }
  };

  const handleSearch = async (formData: FormData) => {
    if (searchInFlightRef.current) return;
    const pickup = ((formData.get('pickup') as string) || pickupId).trim();
    const destination = ((formData.get('destination') as string) || destinationId).trim();
    const travelDate = formData.get('travelDate') as string;
    const seatsStr = formData.get('seats') as string;
    const seats = parseInt(seatsStr || '1');

    if (!pickup || !destination) {
      setLocationError({
        pickup: !pickup,
        destination: !destination,
        message: 'Please select both a pickup location and a destination from the list.',
      });
      return;
    }
    if (pickup === destination) {
      setLocationError({
        pickup: true,
        destination: true,
        message: 'Pickup and destination must be different locations.',
      });
      return;
    }

    searchInFlightRef.current = true;
    setLocationError(null);
    setSearchLoading(true);
    setTicketResult(null);

    setSearchParams({ seats: seatsStr || '1', travelDate, pickupId: pickup, destinationId: destination });

    try {
      const result = await searchSchedules(pickup, destination, travelDate, seats);

      if (result.success && result.schedules) {
        setAvailableSchedules(result.schedules);
        setSearchStep(1);
      } else {
        setTicketResult({ success: false, error: result.error || 'Failed to search buses.' });
      }
    } catch {
      setTicketResult({ success: false, error: 'Unable to search buses right now. Please try again.' });
    } finally {
      searchInFlightRef.current = false;
      setSearchLoading(false);
    }
  };

  const handleSeatBooked = (result: BookingResult) => {
    setSeatModalSchedule(null);
    setTicketResult(result);
  };

  const handleWholeVehicleBooking = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busInFlightRef.current || availabilityLoading) return;
    const bookedIds = [...selectedBuses].filter((id) => !reservedBusSet.has(id));
    if (bookedIds.length === 0) {
      setBusResult({ success: false, error: 'Please select at least one available bus.' });
      wholeBusFormCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    if (!currentUserRef.current) {
      setBusResult({ success: false, error: 'AUTH_REQUIRED' });
      wholeBusFormCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    setCharterPhoneError(null);
    setCharterPhoneModalOpen(true);
  };

  const handleConfirmCharterSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busInFlightRef.current || availabilityLoading) return;

    const phoneRes = normalizeIndianPhoneNumber(charterPhone);
    if (!phoneRes.valid) {
      setCharterPhoneError(
        phoneRes.error || 'Please enter a valid 10-digit Indian mobile number.'
      );
      return;
    }

    const bookedIds = [...selectedBuses].filter((id) => !reservedBusSet.has(id));
    if (bookedIds.length === 0) {
      setCharterPhoneModalOpen(false);
      setBusResult({ success: false, error: 'Please select at least one available bus.' });
      wholeBusFormCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }

    const formEl = wholeBusFormRef.current;
    const formData = formEl ? new FormData(formEl) : new FormData();
    const bookingDate = wholeBusTravelDate;

    setCharterPhoneError(null);
    setCharterPhoneModalOpen(false);
    busInFlightRef.current = true;
    setBusLoading(true);
    setBusResult(null);
    formData.set('travelDate', bookingDate);
    formData.set('vehicleIds', JSON.stringify(bookedIds));
    formData.set('contactPhone', phoneRes.normalized);

    try {
      const result = await createWholeVehicleBooking(formData);
      if (result.success) {
        setSelectedBuses([]);
        setCharterPhone('');
        setReservationsByDate((prev) => ({
          ...prev,
          [bookingDate]: Array.from(new Set([...(prev[bookingDate] || []), ...bookedIds])),
        }));
        void syncUpcomingReservations(true);
      } else if ('reservedConflict' in result && result.reservedConflict) {
        void syncUpcomingReservations(true);
      }
      setBusResult(result);
    } catch (err) {
      console.error('Error in createWholeVehicleBooking:', err);
      setBusResult({ success: false, error: 'An unexpected error occurred.' });
    } finally {
      busInFlightRef.current = false;
      setBusLoading(false);
      setTimeout(() => {
        wholeBusFormCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 60);
    }
  };

  return (
    <main className="pt-20 font-sans text-[#191c1d]">
      <BroadcastAlertBanner initialBroadcasts={initialBroadcasts} />

      {/* Hero Section with Map Gradient */}
      <section className="relative min-h-[650px] lg:min-h-screen flex items-center justify-center overflow-hidden pt-6 pb-16">
        {/* Dynamic Gradient Background */}
        <div className="absolute inset-0 primary-gradient opacity-10"></div>
        <div className="absolute inset-0 opacity-40" style={{ backgroundImage: "radial-gradient(circle at 20% 50%, #00affe 0%, transparent 50%), radial-gradient(circle at 80% 80%, #004d40 0%, transparent 50%)" }}></div>

        <div className="container mx-auto px-5 lg:px-10 z-10 grid lg:grid-cols-2 gap-12 items-center relative">
          <div className="space-y-8 pt-10 lg:pt-0 text-center lg:text-left">
            <h1 className="text-4xl md:text-6xl lg:text-7xl font-bold leading-[1.1] text-[#00342b] tracking-tight">
              Your Trusted <span className="text-[#006493]">Bus Booking</span> Platform.
            </h1>
            <p className="text-lg lg:text-xl text-[#3f4945] max-w-xl mx-auto lg:mx-0 leading-relaxed">
              Easy and reliable bus ticket booking across Silchar and Barak Valley. Safe, comfortable journeys every time.
            </p>
            <div className="flex flex-wrap gap-4 justify-center lg:justify-start">
              <div className="flex items-center gap-2.5 px-5 py-2.5 rounded-full glass border border-white/40 shadow-sm hover:scale-105 transition-transform cursor-default">
                <span className="material-symbols-outlined text-[#006493] text-[22px]">verified_user</span>
                <span className="text-sm lg:text-base font-semibold text-[#00342b]">Verified Buses</span>
              </div>
              <div className="flex items-center gap-2.5 px-5 py-2.5 rounded-full glass border border-white/40 shadow-sm hover:scale-105 transition-transform cursor-default">
                <span className="material-symbols-outlined text-[#006493] text-[22px]">task_alt</span>
                <span className="text-sm lg:text-base font-semibold text-[#00342b]">Instant Booking</span>
              </div>
              <div className="flex items-center gap-2.5 px-5 py-2.5 rounded-full glass border border-white/40 shadow-sm hover:scale-105 transition-transform cursor-default">
                <span className="material-symbols-outlined text-[#006493] text-[22px]">support_agent</span>
                <span className="text-sm lg:text-base font-semibold text-[#00342b]">24/7 Support</span>
              </div>
            </div>
            <div className="flex flex-col sm:flex-row gap-3 justify-center lg:justify-start pt-2">
              <button
                type="button"
                onClick={scrollToBuses}
                className="group px-8 py-3.5 rounded-full border-2 border-[#006493] text-[#006493] font-bold text-base hover:bg-[#006493] hover:text-white transition-all duration-300 shadow-sm flex items-center justify-center gap-2"
              >
                Book a Whole Bus <span className="group-hover:translate-x-1 transition-transform inline-block">→</span>
              </button>
              <button
                type="button"
                onClick={handleHeroTrackCta}
                className="px-8 py-3.5 rounded-full bg-[#004d40] text-white font-bold text-base hover:bg-[#00382d] transition-all duration-300 shadow-md flex items-center justify-center gap-2.5"
                data-testid="hero-track-live-cta"
              >
                <span className="relative flex h-2.5 w-2.5">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#00E676] opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-[#00E676]"></span>
                </span>
                Track Bus Live
              </button>
            </div>
          </div>

          {/* Floating Booking Card */}
          <div ref={heroCardRef} className="glass p-8 rounded-3xl border border-white/50 luminous-shadow relative w-full max-w-xl mx-auto">
            {heroTab === 'track' ? (
              <div className="absolute -top-4 -right-4 bg-emerald-600 text-white px-4 py-1 rounded-full text-xs font-bold shadow-lg uppercase tracking-wider flex items-center gap-1.5">
                <span className="relative flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-white opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-white"></span>
                </span>
                Live Radar
              </div>
            ) : (
              <div className="absolute -top-4 -right-4 bg-[#00affe] text-[#003f5f] px-4 py-1 rounded-full text-xs font-bold shadow-lg uppercase tracking-wider">
                Pre-book & Save
              </div>
            )}

            {/* Mode Switcher: Book Tickets vs Track Bus Live */}
            <div className="flex items-center gap-1.5 p-1 bg-[#f0f4f3] rounded-2xl mb-6 border border-[#e0e8e5]">
              <button
                type="button"
                onClick={() => switchHeroTab('book')}
                className={`flex-1 py-2.5 px-3 rounded-xl text-xs sm:text-sm font-bold transition-all flex items-center justify-center gap-2 ${
                  heroTab === 'book'
                    ? 'bg-white text-[#00342b] shadow-sm'
                    : 'text-[#3f4945] hover:text-[#00342b]'
                }`}
                data-testid="hero-tab-book"
              >
                <span className="material-symbols-outlined text-[18px]">confirmation_number</span>
                Book Tickets
              </button>
              <button
                type="button"
                onClick={() => switchHeroTab('track')}
                className={`flex-1 py-2.5 px-3 rounded-xl text-xs sm:text-sm font-bold transition-all flex items-center justify-center gap-2 ${
                  heroTab === 'track'
                    ? 'bg-white text-[#00342b] shadow-sm'
                    : 'text-[#3f4945] hover:text-[#00342b]'
                }`}
                data-testid="track-bus-live-tab"
              >
                <span className="relative flex h-2.5 w-2.5">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#00E676] opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-[#00E676]"></span>
                </span>
                Track Bus Live
              </button>
            </div>

            <div ref={parent} className="space-y-6">
              {heroTab === 'track' ? (
                /* Track Bus Live Panel */
                !currentUser ? (
                  <div className="p-6 bg-[#004d40]/5 border border-[#004d40]/10 rounded-2xl flex flex-col items-center text-center shadow-sm">
                    <div className="w-14 h-14 bg-white rounded-full flex items-center justify-center mb-3 shadow-sm text-[#006493]">
                      <span className="material-symbols-outlined text-3xl">near_me</span>
                    </div>
                    <h3 className="text-xl font-bold text-[#00342b] mb-1">Live Bus Radar</h3>
                    <p className="text-[#3f4945] text-sm mb-5 max-w-sm">
                      Log in to track all active buses across Silchar and Barak Valley in real time. Open tracking is available to all users with no booking needed!
                    </p>
                    <div className="flex flex-col sm:flex-row gap-3 w-full sm:w-auto">
                      <Link href="/login" className="bg-[#00affe] text-white px-6 py-2.5 rounded-xl font-bold shadow-sm hover:bg-[#009ae0] transition text-center w-full sm:w-auto">
                        Log In to Track
                      </Link>
                      <Link href="/login?mode=signup" className="bg-white text-[#006493] border-2 border-[#006493]/20 px-6 py-2.5 rounded-xl font-bold shadow-sm hover:bg-gray-50 transition text-center w-full sm:w-auto">
                        Create Account
                      </Link>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-4" data-testid="track-bus-live-panel">
                    <div className="flex items-center justify-between pb-1 border-b border-gray-100">
                      <div>
                        <h3 className="text-lg font-bold text-[#00342b] flex items-center gap-2">
                          <span className="material-symbols-outlined text-[#006493] text-[20px]">radar</span>
                          Active &amp; Upcoming Runs
                        </h3>
                        <p className="text-xs text-[#3f4945]">
                          Track today&apos;s buses live or view schedules for tomorrow and day after tomorrow.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={refreshTodaySchedules}
                        disabled={trackLoading}
                        className="text-xs text-[#006493] hover:underline font-semibold flex items-center gap-1 px-2 py-1 rounded hover:bg-black/5 transition"
                        title="Refresh schedules"
                      >
                        <span className={`material-symbols-outlined text-[16px] ${trackLoading ? 'animate-spin' : ''}`}>
                          refresh
                        </span>
                        <span>Refresh</span>
                      </button>
                    </div>

                    {/* 3-day switcher: Today / Tomorrow / Day After */}
                    <div
                      className="grid grid-cols-3 gap-1.5 bg-[#f2f4f5] p-1 rounded-xl border border-[#bfc9c4]/30"
                      role="tablist"
                      aria-label="Select schedule day"
                    >
                      {trackDays.map((day) => {
                        const isActive = trackDayOffset === day.offset;
                        const count = schedulesByDay[day.offset]?.length ?? 0;
                        return (
                          <button
                            key={day.dateStr}
                            type="button"
                            role="tab"
                            aria-selected={isActive}
                            onClick={() => setTrackDayOffset(day.offset)}
                            className={`px-2 py-2 rounded-lg text-center transition-all flex flex-col items-center justify-center gap-0.5 ${
                              isActive
                                ? 'bg-[#00342b] text-white shadow-sm'
                                : 'text-[#3f4945] hover:bg-white/70'
                            }`}
                          >
                            <span className="text-[11px] sm:text-xs font-bold leading-tight whitespace-nowrap">
                              {day.label}
                            </span>
                            <span
                              className={`text-[10px] font-semibold leading-tight ${
                                isActive ? 'text-[#7ee3ff]' : 'text-[#707975]'
                              }`}
                            >
                              {day.shortDate} • {count}
                            </span>
                          </button>
                        );
                      })}
                    </div>

                    {/* Search active buses by pickup and destination */}
                    <div className="bg-[#f4f8f7] border border-[#004d40]/10 rounded-2xl p-3 space-y-2.5">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <SearchableLocationSelect
                          id="track-pickup"
                          name="trackPickup"
                          label="Pickup"
                          placeholder="Search pickup"
                          icon="location_on"
                          options={locations}
                          value={trackPickupId}
                          excludedId={trackDestinationId}
                          required={false}
                          onChange={setTrackPickupId}
                        />
                        <SearchableLocationSelect
                          id="track-destination"
                          name="trackDestination"
                          label="Destination"
                          placeholder="Search destination"
                          icon="near_me"
                          options={locations}
                          value={trackDestinationId}
                          excludedId={trackPickupId}
                          required={false}
                          onChange={setTrackDestinationId}
                        />
                      </div>
                      {hasTrackFilter && (
                        <div className="flex items-center justify-between text-[11px] px-1">
                          <span className="font-semibold text-[#3f4945]">
                            {filteredTodaySchedules.length} matching run
                            {filteredTodaySchedules.length === 1 ? '' : 's'}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setTrackPickupId('');
                              setTrackDestinationId('');
                            }}
                            className="font-bold text-[#006493] hover:underline inline-flex items-center gap-0.5"
                          >
                            <span className="material-symbols-outlined text-[14px]">close</span>
                            Clear filter
                          </button>
                        </div>
                      )}
                    </div>

                    {trackLoading ? (
                      <div className="p-8 flex flex-col items-center justify-center text-center">
                        <div className="w-8 h-8 border-3 border-[#006493]/20 border-t-[#006493] rounded-full animate-spin mb-3" />
                        <p className="text-xs font-bold text-[#00342b]">Fetching schedules...</p>
                      </div>
                    ) : activeDaySchedules.length === 0 ? (
                      <div className="p-8 bg-[#f8fafb] rounded-2xl border border-[#e1e3e4] text-center space-y-3">
                        <span className="material-symbols-outlined text-4xl text-gray-400">directions_bus</span>
                        <h4 className="font-bold text-[#00342b] text-base">
                          No Runs Scheduled for {selectedTrackDay.emptyLabel} Yet
                        </h4>
                        <p className="text-xs text-[#3f4945] max-w-sm mx-auto leading-relaxed">
                          Operators configure rolling daily departures. Please check back shortly or search upcoming dates.
                        </p>
                        <button
                          type="button"
                          onClick={() => switchHeroTab('book')}
                          className="mt-2 text-xs font-bold text-[#006493] hover:underline inline-flex items-center gap-1"
                        >
                          Search &amp; Book Upcoming Trips &rarr;
                        </button>
                      </div>
                    ) : filteredTodaySchedules.length === 0 ? (
                      <div className="p-6 bg-[#f8fafb] rounded-2xl border border-[#e1e3e4] text-center space-y-2.5">
                        <span className="material-symbols-outlined text-3xl text-gray-400">search_off</span>
                        <h4 className="font-bold text-[#00342b] text-sm">No Buses Match This Route</h4>
                        <p className="text-xs text-[#3f4945] max-w-xs mx-auto leading-relaxed">
                          Try a different pickup or destination, or view all runs for {selectedTrackDay.emptyLabel.toLowerCase()}.
                        </p>
                        <button
                          type="button"
                          onClick={() => {
                            setTrackPickupId('');
                            setTrackDestinationId('');
                          }}
                          className="mt-1 text-xs font-bold text-[#006493] hover:underline inline-flex items-center gap-1"
                        >
                          Show All Runs
                        </button>
                      </div>
                    ) : (
                      <div className="flex flex-col gap-3 max-h-[360px] overflow-y-auto pr-1 custom-scrollbar" data-testid="today-schedules-list">
                        {filteredTodaySchedules.map((schedule) => {
                          const origin = schedule.routes?.origin?.name || 'Silchar';
                          const dest = schedule.routes?.destination?.name || 'Sribhumi';
                          const busName = schedule.vehicles?.name || 'Transit Coach';
                          const regNo = schedule.vehicles?.registration_number;
                          const depDate = new Date(schedule.departure_time);
                          const depTimeStr = !isNaN(depDate.getTime())
                            ? depDate.toLocaleTimeString('en-IN', {
                                hour: '2-digit',
                                minute: '2-digit',
                                hour12: true,
                                timeZone: 'Asia/Kolkata'
                              })
                            : schedule.departure_time;
                          const isLive = schedule.status === 'in_transit';
                          const isBoarding = schedule.status === 'boarding';
                          const isPaused = schedule.status === 'paused';
                          const isDepartedEarlier = !isLive && !isBoarding && !isPaused && nowMs > 0 && !isNaN(depDate.getTime()) && depDate.getTime() < nowMs;

                          return (
                            <div
                              key={schedule.id}
                              className={`bg-white/90 border p-4 rounded-2xl shadow-sm hover:shadow-md transition-all flex flex-col gap-3 ${
                                isLive
                                  ? 'border-[#00E676] ring-1 ring-[#00E676]/40'
                                  : isPaused
                                  ? 'border-rose-200 bg-rose-50/20'
                                  : 'border-gray-200'
                              }`}
                              data-testid={`schedule-card-${schedule.id}`}
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="font-bold text-[#00342b] text-base">{busName} {schedule.vehicles?.is_ac ? <span className="text-[10px] px-1 py-0.5 bg-blue-100 text-blue-800 rounded">AC</span> : <span className="text-[10px] px-1 py-0.5 bg-gray-100 text-gray-800 rounded">Non-AC</span>}</span>
                                  {(() => {
                                    const imgs = getVehicleImages(schedule.vehicles);
                                    if (imgs.length === 0) return null;
                                    return (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setBusGallery({
                                            name: busName,
                                            registrationNumber: regNo,
                                            seats: schedule.total_seats,
                                            features: schedule.vehicles?.features,
                                            images: imgs,
                                            initialIndex: 0,
                                          })
                                        }
                                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#f0f9f6] text-[#004d40] border border-[#004d40]/20 hover:bg-[#e2f1ec] transition"
                                      >
                                        <span className="material-symbols-outlined text-[12px]">photo_library</span>
                                        {imgs.length > 1 ? `${imgs.length} Photos` : 'Photo'}
                                      </button>
                                    );
                                  })()}
                                </div>

                                {/* Right Side: Bus Number & Status Badge */}
                                <div className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
                                  {regNo && (
                                    <span className="text-[11px] font-mono font-semibold bg-gray-100 text-gray-700 border border-gray-200 px-2 py-0.5 rounded-md">
                                      {regNo}
                                    </span>
                                  )}
                                  {isLive ? (
                                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-[#e8f5e9] text-[#2e7d32] border border-[#a5d6a7]">
                                      <span className="relative flex h-2 w-2">
                                        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#00E676] opacity-75"></span>
                                        <span className="relative inline-flex rounded-full h-2 w-2 bg-[#00E676]"></span>
                                      </span>
                                      LIVE
                                    </span>
                                  ) : isBoarding ? (
                                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-amber-50 text-amber-800 border border-amber-200">
                                      Boarding
                                    </span>
                                  ) : isPaused ? (
                                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-rose-50 text-rose-700 border border-rose-200">
                                      Paused
                                    </span>
                                  ) : !isDepartedEarlier ? (
                                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-blue-50 text-blue-700 border border-blue-200">
                                      Upcoming
                                    </span>
                                  ) : null}
                                </div>
                              </div>

                              <div className="w-full flex flex-wrap items-center gap-1.5 p-2.5 bg-gray-50 border border-gray-100 rounded-xl">
                                {(() => {
                                  const arrTimeStr = !isNaN(new Date(schedule.arrival_time).getTime())
                                    ? new Date(schedule.arrival_time).toLocaleTimeString('en-IN', {
                                        hour: '2-digit',
                                        minute: '2-digit',
                                        hour12: true,
                                        timeZone: 'Asia/Kolkata',
                                      })
                                    : schedule.arrival_time;

                                  let allStops: Array<{
                                    name: string;
                                    time: string | null;
                                    isOrigin?: boolean;
                                    isDestination?: boolean;
                                  }> = [];
                                  if (schedule.station_times && schedule.station_times.length > 0) {
                                    allStops = schedule.station_times.map((st, idx, arr) => ({
                                      name: st.name,
                                      time: st.time,
                                      isOrigin: idx === 0,
                                      isDestination: idx === arr.length - 1,
                                    }));
                                  } else {
                                    const stops = schedule.routes?.route_stops || [];
                                    allStops = [
                                      { name: origin, time: depTimeStr, isOrigin: true },
                                      ...stops
                                        .sort((a, b) => a.stop_order - b.stop_order)
                                        .map((s) => ({
                                          name: s.location?.name || s.custom_name || 'Stop',
                                          time: null,
                                        })),
                                      { name: dest, time: arrTimeStr, isDestination: true },
                                    ];
                                  }

                                  const segments = groupStopsIntoTimedSegments(allStops);

                                  return segments.map((seg, segIdx) => {
                                    const showArrow = segIdx < segments.length - 1;
                                    if (seg.kind === 'stop') {
                                      return (
                                        <div key={seg.key} className="flex items-center gap-1.5">
                                          <div className="flex flex-col items-center min-w-[40px]">
                                            <span className="text-[11px] font-bold text-[#00342b] leading-tight text-center">
                                              {seg.stop.name}
                                            </span>
                                            {seg.stop.time && (
                                              <span className="text-[9px] font-bold text-[#006493]">
                                                {seg.stop.time}
                                              </span>
                                            )}
                                          </div>
                                          {showArrow && (
                                            <span className="material-symbols-outlined text-[14px] text-[#00affe]/50 -mt-2">
                                              arrow_forward
                                            </span>
                                          )}
                                        </div>
                                      );
                                    }

                                    const groupKey = `${schedule.id}-${seg.key}`;
                                    const isExpanded = Boolean(expandedTrackStops[groupKey]);
                                    return (
                                      <div key={seg.key} className="flex flex-wrap items-center gap-1.5">
                                        {isExpanded ? (
                                          <>
                                            {seg.stops.map((hiddenStop, hIdx) => (
                                              <div key={`${seg.key}-${hIdx}`} className="flex items-center gap-1.5">
                                                <span className="text-[10px] font-semibold text-[#3f4945] bg-white border border-gray-200 px-2 py-0.5 rounded-full">
                                                  {hiddenStop.name}
                                                </span>
                                                <span className="material-symbols-outlined text-[12px] text-[#00affe]/40">
                                                  arrow_forward
                                                </span>
                                              </div>
                                            ))}
                                            <button
                                              type="button"
                                              onClick={() =>
                                                setExpandedTrackStops((prev) => ({
                                                  ...prev,
                                                  [groupKey]: false,
                                                }))
                                              }
                                              className="text-[10px] font-bold text-[#006493] hover:underline px-1 cursor-pointer"
                                            >
                                              Hide
                                            </button>
                                          </>
                                        ) : (
                                          <button
                                            type="button"
                                            onClick={() =>
                                              setExpandedTrackStops((prev) => ({
                                                ...prev,
                                                [groupKey]: true,
                                              }))
                                            }
                                            className="inline-flex items-center gap-0.5 text-[10px] font-bold text-[#006493] bg-[#e6f5ff] hover:bg-[#d1ecff] border border-[#00affe]/30 px-2 py-0.5 rounded-full transition cursor-pointer"
                                          >
                                            +{seg.stops.length} stop{seg.stops.length > 1 ? 's' : ''}
                                          </button>
                                        )}
                                        {showArrow && (
                                          <span className="material-symbols-outlined text-[14px] text-[#00affe]/50">
                                            arrow_forward
                                          </span>
                                        )}
                                      </div>
                                    );
                                  });
                                })()}
                              </div>

                              {schedule.pause_reason && (
                                <div className="text-[11px] bg-amber-50 text-amber-900 border border-amber-200 px-2.5 py-1.5 rounded-lg flex items-center gap-1.5">
                                  <span className="material-symbols-outlined text-[14px] text-amber-700 shrink-0">info</span>
                                  <span className="truncate">{schedule.pause_reason}</span>
                                </div>
                              )}



                              {/* Action Button: Show Track Bus Live only when driver has shared live GPS */}
                              {schedule.has_live_location ? (
                                <Link
                                  href={`/bookings/track/${schedule.id}`}
                                  className="w-full bg-[#004d40] hover:bg-[#00382d] text-white py-2.5 px-4 rounded-xl font-bold text-xs sm:text-sm shadow-sm hover:shadow transition-all flex items-center justify-center gap-1.5 group"
                                  data-testid={`track-button-${schedule.id}`}
                                >
                                  <span className="material-symbols-outlined text-[16px] text-[#00affe] group-hover:scale-110 transition-transform">
                                    near_me
                                  </span>
                                  Track Bus Live
                                  <span className="material-symbols-outlined text-[14px] group-hover:translate-x-0.5 transition-transform">
                                    arrow_forward
                                  </span>
                                </Link>
                              ) : (
                                <div className="w-full py-2 px-3 rounded-xl bg-gray-100 text-gray-500 text-xs font-semibold text-center flex items-center justify-center gap-1.5">
                                  <span className="material-symbols-outlined text-[15px]">location_off</span>
                                  Live location not shared by driver yet
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )
              ) : !platformSettings.ticket_booking_enabled ? (
                <div className="p-8 bg-gradient-to-b from-amber-50/70 to-white rounded-3xl flex flex-col items-center text-center border border-amber-200 shadow-sm space-y-4">
                  <div className="w-16 h-16 rounded-full bg-amber-100 text-amber-800 flex items-center justify-center shadow-inner">
                    <span className="material-symbols-outlined text-3xl">pause_circle</span>
                  </div>
                  <div className="space-y-2">
                    <h3 className="text-xl font-bold text-[#00342b]">
                      Ticket Booking Temporarily Unavailable
                    </h3>
                    <p className="text-sm text-[#3f4945] leading-relaxed max-w-md">
                      {platformSettings.ticket_booking_unavailable_message}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => switchHeroTab('track')}
                    className="px-6 py-2.5 rounded-xl bg-[#004d40] text-white text-sm font-bold hover:bg-[#00382d] transition flex items-center gap-2"
                  >
                    <span className="material-symbols-outlined text-[18px]">near_me</span>
                    Track Bus Live Instead
                  </button>
                </div>
              ) : ticketResult?.error && ticketResult.error === 'AUTH_REQUIRED' ? (
                <div className="p-6 bg-[#004d40]/5 border border-[#004d40]/10 rounded-2xl flex flex-col items-center text-center shadow-sm">
                  <span className="material-symbols-outlined text-4xl text-[#006493] mb-2">account_circle</span>
                  <h3 className="text-xl font-bold text-[#00342b] mb-2">Almost there!</h3>
                  <p className="text-[#3f4945] text-sm mb-5">You need an account to secure your booking and receive driver details.</p>
                  <div className="flex flex-col sm:flex-row gap-3 w-full sm:w-auto">
                    <Link href="/login" className="bg-[#00affe] text-white px-6 py-2.5 rounded-xl font-bold shadow-sm hover:bg-[#009ae0] transition text-center w-full sm:w-auto">Log In</Link>
                    <Link href="/login?mode=signup" className="bg-white text-[#006493] border-2 border-[#006493]/20 px-6 py-2.5 rounded-xl font-bold shadow-sm hover:bg-gray-50 transition text-center w-full sm:w-auto">Create Account</Link>
                  </div>
                </div>
              ) : ticketResult?.error ? (
                (() => {
                  const isDisrupted = ticketResult.error.includes('Service Paused') || 
                                     ticketResult.error.includes('Service Suspended') ||
                                     ticketResult.error.toLowerCase().includes('disruption') ||
                                     ticketResult.error.toLowerCase().includes('suspended') ||
                                     ticketResult.error.toLowerCase().includes('paused');

                  return (
                    <div className={`p-8 bg-gradient-to-b from-[#f4fbf9] to-white rounded-3xl flex flex-col items-center text-center border shadow-sm relative overflow-hidden ${
                      isDisrupted ? 'border-amber-300' : 'border-[#e2f1ec]'
                    }`}>
                      <div className={`absolute top-0 left-0 w-full h-1.5 ${
                        isDisrupted ? 'bg-gradient-to-r from-amber-500 to-red-500' : 'bg-gradient-to-r from-[#00affe] to-[#006493]'
                      }`}></div>
                      <div className={`w-20 h-20 rounded-full flex items-center justify-center mb-5 shadow-inner ${
                        isDisrupted ? 'bg-amber-100 text-amber-800' : 'bg-[#e2f1ec] text-[#006493]'
                      }`}>
                        <span className="material-symbols-outlined text-4xl">
                          {isDisrupted ? 'warning' : ticketResult.error.includes('seats') || ticketResult.error.includes('schedules') ? 'event_busy' : 'error_outline'}
                        </span>
                      </div>
                      <h3 className="text-2xl font-bold text-[#00342b] mb-3">
                        {isDisrupted ? 'Service Notice' : ticketResult.error.includes('seats') || ticketResult.error.includes('schedules') ? 'Fully Booked' : 'Search Update'}
                      </h3>
                      <p className="text-[#3f4945] text-base mb-8 px-2 sm:px-6 leading-relaxed">
                        {isDisrupted ? (
                          <>
                            <span className="font-semibold text-amber-950 block mb-2">{ticketResult.error}</span>
                            <span className="text-xs text-gray-500 block">Our operators actively monitor regional route road conditions (such as monsoon flooding or landslides). Please check back later or choose another date.</span>
                          </>
                        ) : ticketResult.error.includes('seats') ? "We couldn't find any buses with enough available seats for this route on your selected date." : 
                         ticketResult.error.includes('schedules') ? "There are no buses scheduled for this route on your selected date." : 
                         ticketResult.error}
                        {!isDisrupted && (
                          <>
                            <br />
                            <span className="text-sm mt-3 inline-block text-gray-500 font-medium">Don&apos;t worry, adjusting your date or route usually helps!</span>
                          </>
                        )}
                      </p>
                      
                      <div className="flex flex-col sm:flex-row w-full gap-3 sm:px-4">
                        <button
                          type="button"
                          onClick={() => {
                            setTicketResult(null)
                            setSearchStep(0)
                          }}
                          className="bg-[#00affe] text-white px-6 py-3.5 rounded-xl font-bold shadow-md hover:bg-[#009ae0] hover:shadow-lg hover:-translate-y-0.5 transition-all w-full flex items-center justify-center gap-2"
                        >
                          <span className="material-symbols-outlined text-[20px]">edit_calendar</span> Modify Search
                        </button>
                      </div>
                    </div>
                  );
                })()
              ) : ticketResult?.success ? (
                <div className="p-6 bg-green-50 rounded-xl flex flex-col items-center text-center">
                  <h3 className="text-2xl font-bold text-green-800 mb-2">Booking Confirmed!</h3>
                  <p className="text-green-700 mb-2">Reference: <strong>{ticketResult.booking_reference}</strong></p>
                  {ticketResult.seat_numbers && ticketResult.seat_numbers.length > 0 && (
                    <p className="text-sm font-bold text-[#004d40] bg-white border border-green-200 px-3 py-1 rounded-full mb-4">
                      Seat{ticketResult.seat_numbers.length === 1 ? '' : 's'}: {formatSeatNumbers(ticketResult.seat_numbers)}
                    </p>
                  )}
                  <a
                    href={`https://wa.me/${(ticketResult.operator_whatsapp || '').replace(/[^0-9]/g, '')}?text=Hello,%20I%20have%20booked%20a%20ticket%20on%20Pather%20Saathi.%20My%20booking%20reference%20is%20${ticketResult.booking_reference}${ticketResult.seat_numbers?.length ? `%20(Seats:%20${encodeURIComponent(formatSeatNumbers(ticketResult.seat_numbers))})` : ''}.`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="button-gradient text-white px-6 py-3 rounded-xl font-bold shadow-md hover:opacity-90 transition"
                  >
                    Confirm via WhatsApp
                  </a>
                  <button
                    type="button"
                    onClick={() => {
                      setTicketResult(null)
                      setSearchStep(0)
                    }}
                    className="mt-4 text-sm text-[#3f4945] font-semibold hover:underline"
                  >
                    Book another ticket
                  </button>
                </div>
              ) : searchStep === 0 ? (
                <form action={handleSearch} className="space-y-6">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <SearchableLocationSelect
                      id="pickup"
                      name="pickup"
                      label="Pickup Location"
                      placeholder="Search pickup"
                      icon="location_on"
                      options={locations}
                      value={pickupId}
                      excludedId={destinationId}
                      error={Boolean(locationError?.pickup)}
                      onChange={(id) => {
                        setPickupId(id)
                        setLocationError(null)
                      }}
                    />
                    <SearchableLocationSelect
                      id="destination"
                      name="destination"
                      label="Destination"
                      placeholder="Search destination"
                      icon="near_me"
                      options={locations}
                      value={destinationId}
                      excludedId={pickupId}
                      error={Boolean(locationError?.destination)}
                      onChange={(id) => {
                        setDestinationId(id)
                        setLocationError(null)
                      }}
                    />
                  </div>
                  {locationError?.message && (
                    <p role="alert" className="text-xs font-semibold text-red-700 bg-red-50 border border-red-200 rounded-xl px-3.5 py-2 flex items-center gap-2 -mt-2">
                      <span className="material-symbols-outlined text-[16px] shrink-0">error</span>
                      <span>{locationError.message}</span>
                    </p>
                  )}

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <label htmlFor="travelDate" className="text-sm font-semibold text-[#3f4945] ml-1">Travel Date</label>
                      <div className="flex items-center gap-3 bg-white border border-[#bfc9c4] rounded-xl px-4 py-3 focus-within:ring-2 focus-within:ring-[#00affe] transition-all overflow-hidden">
                        <span className="material-symbols-outlined text-[#006493]">calendar_today</span>
                        <input id="travelDate" type="date" name="travelDate" defaultValue={todayDate} required min={todayDate} className="bg-transparent border-none p-0 focus:ring-0 text-base w-full text-[#00342b] font-semibold outline-none" />
                      </div>
                    </div>
                    <div className="space-y-2">
                      <label htmlFor="seats" className="text-sm font-semibold text-[#3f4945] ml-1">Passengers</label>
                      <div className="flex items-center gap-3 bg-white border border-[#bfc9c4] rounded-xl px-4 py-3 focus-within:ring-2 focus-within:ring-[#00affe] transition-all overflow-hidden">
                        <span className="material-symbols-outlined text-[#006493]">group</span>
                        <select id="seats" name="seats" required className="bg-transparent border-none p-0 focus:ring-0 text-base w-full text-[#00342b] font-semibold appearance-none outline-none">
                          <option value="">Select Seats</option>
                          {Array.from({ length: 20 }, (_, i) => (
                            <option key={i + 1} value={i + 1}>{i + 1} Passenger{i > 0 ? 's' : ''}</option>
                          ))}
                        </select>
                      </div>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={searchLoading}
                    className="group w-full button-gradient text-white py-4 rounded-xl font-semibold text-base shadow-xl hover:shadow-2xl active:scale-95 transition-all flex items-center justify-center gap-2 disabled:opacity-70"
                  >
                    {searchLoading ? (
                      <span className="flex items-center gap-2"><span className="animate-spin material-symbols-outlined">progress_activity</span> Searching...</span>
                    ) : (
                      <>Search Buses <span className="material-symbols-outlined group-hover:translate-x-1 transition-transform">arrow_forward</span></>
                    )}
                  </button>
                </form>
              ) : (
                <div className="space-y-4">
                  <div className="flex items-center justify-between mb-2">
                    <h3 className="text-xl font-bold text-[#00342b]">Available Buses</h3>
                    <button 
                      onClick={() => setSearchStep(0)} 
                      className="text-sm text-[#006493] hover:underline font-semibold flex items-center gap-1"
                    >
                      <span className="material-symbols-outlined text-[16px]">edit</span> Modify Search
                    </button>
                  </div>
                  
                  <div className="flex flex-col gap-3 max-h-[350px] overflow-y-auto pr-2 custom-scrollbar">
                    {orderedAvailableSchedules.map((schedule, schedIdx) => {
                      const depDateObj = new Date(schedule.departure_time)
                      const depTime = depDateObj.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' })
                      const arrTime = new Date(schedule.arrival_time).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' })
                      const busName = schedule.vehicles?.name || 'Bus'
                      const isUpcoming = nowMs === 0 || (!isNaN(depDateObj.getTime()) && depDateObj.getTime() >= nowMs)
                      const isFirstUpcoming = schedIdx === 0 && isUpcoming
                      
                      return (
                        <div key={schedule.id} className={`bg-white/80 border p-4 rounded-2xl shadow-sm hover:shadow-md transition-shadow flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${isFirstUpcoming ? 'border-[#00affe]/60 ring-1 ring-[#00affe]/30' : 'border-white'}`}>
                          <div>
                            <h4 className="font-bold text-[#00342b] text-lg flex items-center gap-2 flex-wrap">
                              {busName}
                              {schedule.vehicles?.is_ac ? <span className="text-[10px] px-1.5 py-0.5 bg-blue-100 text-blue-800 rounded">AC</span> : <span className="text-[10px] px-1.5 py-0.5 bg-gray-100 text-gray-800 rounded">Non-AC</span>}
                              {isFirstUpcoming && <span className="text-[10px] px-2 py-0.5 bg-[#004d40] text-white rounded-full font-bold">Starts Next</span>}
                              {!isUpcoming && <span className="text-[10px] px-2 py-0.5 bg-gray-100 text-gray-600 rounded-full font-semibold">Earlier Today</span>}
                            </h4>
                            {(() => {
                              const rawStops = Array.isArray(schedule.station_times)
                                ? schedule.station_times
                                : []
                              const startStop = rawStops.length > 0 ? rawStops[0] : null
                              const endStop = rawStops.length >= 2 ? rawStops[rawStops.length - 1] : null
                              const intermediateStops = rawStops.length > 2 ? rawStops.slice(1, -1) : []
                              const dropdownKey = `search-mid-${schedule.id}`
                              const isExpanded = Boolean(expandedTrackStops[dropdownKey])

                              if (!startStop || !endStop) {
                                return (
                                  <div className="flex items-center gap-2 text-sm text-[#3f4945] mt-1.5">
                                    <span className="font-semibold text-[#006493]">{depTime}</span>
                                    <span className="material-symbols-outlined text-[14px]">arrow_forward</span>
                                    <span className="font-semibold text-[#006493]">{arrTime}</span>
                                  </div>
                                )
                              }

                              return (
                                <div className="mt-2 space-y-2 max-w-md">
                                  <div className="flex items-center gap-2 flex-wrap px-3 py-2 bg-gray-50 border border-gray-100 rounded-xl">
                                    <div className="flex flex-col">
                                      <span className="text-xs font-bold text-[#00342b] leading-tight">
                                        {startStop.name}
                                      </span>
                                      <span className="text-[11px] font-bold text-[#006493] font-mono">
                                        {hasStopTime(startStop.time) ? startStop.time : depTime}
                                      </span>
                                    </div>

                                    <span className="material-symbols-outlined text-[14px] text-[#00affe]">
                                      arrow_forward
                                    </span>

                                    <div className="flex flex-col">
                                      <span className="text-xs font-bold text-[#00342b] leading-tight">
                                        {endStop.name}
                                      </span>
                                      <span className="text-[11px] font-bold text-[#006493] font-mono">
                                        {hasStopTime(endStop.time) ? endStop.time : arrTime}
                                      </span>
                                    </div>

                                    {intermediateStops.length > 0 && (
                                      <button
                                        type="button"
                                        aria-expanded={isExpanded}
                                        onClick={() =>
                                          setExpandedTrackStops((prev) => ({
                                            ...prev,
                                            [dropdownKey]: !prev[dropdownKey],
                                          }))
                                        }
                                        className="ml-auto inline-flex items-center gap-0.5 text-[10px] font-bold text-[#006493] bg-[#e6f5ff] hover:bg-[#d1ecff] border border-[#00affe]/30 px-2 py-1 rounded-full transition cursor-pointer shrink-0"
                                      >
                                        {intermediateStops.length} stop{intermediateStops.length > 1 ? 's' : ''}
                                        <span className="material-symbols-outlined text-[14px]">
                                          {isExpanded ? 'expand_less' : 'expand_more'}
                                        </span>
                                      </button>
                                    )}
                                  </div>

                                  {intermediateStops.length > 0 && isExpanded && (
                                    <div className="px-3 py-2 bg-white border border-gray-200 rounded-xl divide-y divide-gray-100">
                                      {intermediateStops.map((stop, sIdx) => (
                                        <div
                                          key={`${dropdownKey}-${sIdx}`}
                                          className="flex items-center justify-between gap-3 py-1.5 text-xs"
                                        >
                                          <span className="font-semibold text-[#3f4945] flex items-center gap-1.5 min-w-0 truncate">
                                            <span className="w-1.5 h-1.5 rounded-full bg-[#00affe] shrink-0" />
                                            {stop.name}
                                          </span>
                                          {hasStopTime(stop.time) && (
                                            <span className="font-mono text-[11px] font-bold text-[#006493] shrink-0">
                                              {stop.time}
                                            </span>
                                          )}
                                        </div>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              )
                            })()}
                            <div className="mt-2 flex flex-wrap items-center gap-2">
                              <span className="text-xs font-semibold px-2 py-0.5 bg-green-50 text-green-700 rounded-md inline-block">
                                {schedule.available_seats} Seats Available
                              </span>
                              {(() => {
                                const imgs = getVehicleImages(schedule.vehicles);
                                if (imgs.length === 0) return null;
                                return (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setBusGallery({
                                        name: busName,
                                        registrationNumber: schedule.vehicles?.registration_number,
                                        seats: schedule.total_seats,
                                        images: imgs,
                                        initialIndex: 0,
                                      })
                                    }
                                    className="inline-flex items-center gap-1 text-xs font-semibold px-2 py-0.5 bg-[#f0f9f6] text-[#004d40] border border-[#004d40]/20 rounded-md hover:bg-[#e2f1ec] transition"
                                  >
                                    <span className="material-symbols-outlined text-[14px]">photo_library</span>
                                    {imgs.length > 1 ? `Photos (${imgs.length})` : 'View Photo'}
                                  </button>
                                );
                              })()}
                            </div>
                            {schedule.is_bookable_for_route === false && (
                              <p className="mt-2 text-[11px] font-medium text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 flex items-start gap-1.5 max-w-md">
                                <span className="material-symbols-outlined text-[14px] text-amber-700 shrink-0 mt-0.5">info</span>
                                <span>
                                  {schedule.booking_restriction_message ||
                                    'Booking is not available from this station. Please modify your search.'}
                                </span>
                              </p>
                            )}
                          </div>
                          
                          <div className="flex flex-col items-end gap-2">
                            <div className="text-xl font-bold text-[#00342b]">₹{(schedule.base_fare || 0) * parseInt(searchParams.seats || "1")}</div>
                            {(() => {
                              const isSeatBookingDisabled =
                                schedule.vehicles?.seat_booking_enabled === false
                              const isUntimedRouteBooking =
                                schedule.is_bookable_for_route === false
                              const advanceCheck = isWithinAdvanceBookingWindow(
                                schedule.departure_time,
                                schedule.vehicles?.advance_booking_days,
                                nowMs > 0 ? new Date(nowMs) : new Date()
                              )
                              const isAdvanceRestricted = !advanceCheck.allowed
                              const isBookingClosed =
                                isSeatBookingDisabled ||
                                isUntimedRouteBooking ||
                                isAdvanceRestricted ||
                                (nowMs > 0 &&
                                  !isNaN(depDateObj.getTime()) &&
                                  depDateObj.getTime() - nowMs <= 10 * 60 * 1000)
                              return (
                                <button
                                  type="button"
                                  disabled={isBookingClosed}
                                  title={
                                    isUntimedRouteBooking
                                      ? schedule.booking_restriction_message ||
                                        'Booking is not available from this station. Please modify your search.'
                                      : isAdvanceRestricted
                                        ? advanceCheck.error
                                        : undefined
                                  }
                                  onClick={() => {
                                    if (!isBookingClosed) setSeatModalSchedule(schedule)
                                  }}
                                  className={`px-5 py-2 rounded-xl font-bold text-sm flex items-center justify-center gap-1.5 min-w-[130px] transition-all ${
                                    isBookingClosed
                                      ? 'bg-gray-200 text-gray-600 border border-gray-300 cursor-not-allowed'
                                      : 'bg-[#00affe] text-white shadow-md hover:bg-[#009ae0] hover:-translate-y-0.5'
                                  }`}
                                >
                                  <span className="material-symbols-outlined text-[17px]">
                                    {isSeatBookingDisabled
                                      ? 'block'
                                      : isUntimedRouteBooking
                                        ? 'info'
                                        : isAdvanceRestricted
                                          ? 'event_busy'
                                          : isBookingClosed
                                            ? 'schedule'
                                            : 'event_seat'}
                                  </span>
                                  {isSeatBookingDisabled
                                    ? 'Booking Off'
                                    : isUntimedRouteBooking
                                      ? 'Booking Unavailable'
                                      : isAdvanceRestricted
                                        ? formatAdvanceBookingButtonLabel(
                                            schedule.vehicles?.advance_booking_days
                                          )
                                        : isBookingClosed
                                          ? 'Booking Closed'
                                          : 'Select Seats'}
                                </button>
                              )
                            })()}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Minimal Advertisement Strip (auto-hidden when empty/unfilled/unconfigured) */}
      <AdBanner />

      {/* Book Whole Bus Section */}
      <section ref={busesRef} className="py-20 px-5 lg:px-10 max-w-7xl mx-auto">
        <div className="flex flex-col md:flex-row md:items-end justify-between mb-12 gap-4">
          <div className="space-y-2">
            <span className="text-[#006493] font-bold tracking-widest text-xs uppercase">Exclusive Buses</span>
            <h2 className="text-3xl font-bold text-[#00342b]">Book a Whole Bus</h2>
            <p className="text-[#3f4945] text-sm md:text-base max-w-xl">Need a bus for a wedding, picnic, or event? Book an entire bus for your group easily.</p>
          </div>
        </div>

        <form ref={wholeBusFormRef} onSubmit={handleWholeVehicleBooking}>
          {!platformSettings.whole_bus_booking_enabled && (
            <div className="mb-8 p-6 rounded-2xl bg-amber-50 border border-amber-200 flex flex-col sm:flex-row items-start sm:items-center gap-4 shadow-sm">
              <div className="w-12 h-12 rounded-xl bg-amber-100 text-amber-800 flex items-center justify-center shrink-0">
                <span className="material-symbols-outlined text-2xl">pause_circle</span>
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-bold text-[#00342b]">
                  Whole Bus Booking Temporarily Unavailable
                </h3>
                <p className="text-sm text-[#3f4945]">
                  {platformSettings.whole_bus_booking_unavailable_message}
                </p>
              </div>
            </div>
          )}

          {/* Form Actions for whole booking */}
          <div ref={wholeBusFormCardRef} className={`bg-white rounded-[16px] shadow-sm p-6 mb-10 grid grid-cols-1 md:grid-cols-2 gap-5 border border-black/5 luminous-shadow relative z-10 ${!platformSettings.whole_bus_booking_enabled ? 'opacity-60 pointer-events-none select-none' : ''}`}>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5 col-span-1 md:col-span-2">
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2 ml-1">
                  <label htmlFor="wholeBusTravelDate" className="text-sm font-semibold text-[#3f4945]">Travel Date</label>
                  {availabilityLoading && (
                    <span className="text-xs font-semibold text-[#006493] inline-flex items-center gap-1">
                      <span className="material-symbols-outlined animate-spin text-[14px]">progress_activity</span>
                      Checking availability...
                    </span>
                  )}
                </div>
                <input
                  id="wholeBusTravelDate"
                  type="date"
                  name="travelDate"
                  value={wholeBusTravelDate}
                  onChange={(e) => handleWholeBusDateChange(e.target.value)}
                  required
                  min={todayDate}
                  className="w-full border border-[#bfc9c4] rounded-xl px-4 py-3 outline-none focus:ring-2 focus:ring-[#00affe] bg-[#f8fafb]"
                />
              </div>
              <div className="space-y-2">
                <label htmlFor="occasion" className="text-sm font-semibold text-[#3f4945] ml-1">Occasion</label>
                <select
                  id="occasion"
                  name={selectedOccasion === 'Others' ? 'occasion_dropdown' : 'occasion'}
                  value={selectedOccasion}
                  onChange={(e) => setSelectedOccasion(e.target.value)}
                  required
                  className="w-full border border-[#bfc9c4] rounded-xl px-4 py-3 outline-none focus:ring-2 focus:ring-[#00affe] bg-[#f8fafb] appearance-none"
                >
                  <option value="" disabled>Select an occasion</option>
                  <option value="Wedding">Wedding</option>
                  <option value="Reception">Reception</option>
                  <option value="Picnic">Picnic</option>
                  <option value="Others">Others (Please specify)</option>
                </select>
              </div>
              
              {selectedOccasion === 'Others' && (
                <div className="space-y-2 col-span-1 md:col-span-2">
                  <label htmlFor="customOccasion" className="text-sm font-semibold text-[#3f4945] ml-1">Specify Occasion</label>
                  <input
                    id="customOccasion"
                    type="text"
                    name="occasion"
                    placeholder="E.g., Corporate Event, Pilgrimage..."
                    maxLength={100}
                    required
                    className="w-full border border-[#bfc9c4] rounded-xl px-4 py-3 outline-none focus:ring-2 focus:ring-[#00affe] bg-[#f8fafb]"
                  />
                </div>
              )}
            </div>

            {availabilityWarning && (
              <div role="status" className="col-span-1 md:col-span-2 px-4 py-3 bg-amber-50 text-amber-800 border border-amber-200 rounded-xl text-sm font-medium flex items-center gap-2">
                <span className="material-symbols-outlined text-[18px] shrink-0">warning</span>
                <span>{availabilityWarning}</span>
              </div>
            )}

            {busResult?.error && busResult.error === 'AUTH_REQUIRED' ? (
              <div className="col-span-1 md:col-span-2 p-6 bg-[#004d40]/5 border border-[#004d40]/10 rounded-2xl flex flex-col items-center text-center shadow-sm">
                <span className="material-symbols-outlined text-4xl text-[#006493] mb-2">account_circle</span>
                <h3 className="text-xl font-bold text-[#00342b] mb-2">Almost there!</h3>
                <p className="text-[#3f4945] text-sm mb-5">You need an account to submit charter requests and coordinate with operators.</p>
                <div className="flex flex-col sm:flex-row gap-3 w-full sm:w-auto">
                  <Link href="/login" className="bg-[#00affe] text-white px-6 py-2.5 rounded-xl font-bold shadow-sm hover:bg-[#009ae0] transition text-center w-full sm:w-auto">Log In</Link>
                  <Link href="/login?mode=signup" className="bg-white text-[#006493] border-2 border-[#006493]/20 px-6 py-2.5 rounded-xl font-bold shadow-sm hover:bg-gray-50 transition text-center w-full sm:w-auto">Create Account</Link>
                </div>
              </div>
            ) : busResult?.error ? (
              <div className="col-span-1 md:col-span-2 p-4 bg-red-50 text-red-700 rounded-xl font-medium">
                {busResult.error}
              </div>
            ) : null}

            {busResult?.success && (
              <div className="col-span-1 md:col-span-2 p-6 bg-green-50 border border-green-200 rounded-2xl flex flex-col items-center text-center gap-2">
                <div className="w-12 h-12 rounded-full bg-green-100 text-green-700 flex items-center justify-center mb-1">
                  <span className="material-symbols-outlined text-3xl">check_circle</span>
                </div>
                <h3 className="text-2xl font-bold text-green-800">Charter Request Submitted!</h3>
                <p className="text-green-700 text-sm">Reference: <strong>{busResult.booking_reference}</strong></p>
                <p className="text-green-700 text-sm">Vehicles: <strong>{busResult.vehicle_names}</strong></p>
                {busResult.contact_phone && (
                  <p className="text-xs font-semibold text-[#004d40] bg-white border border-green-200 px-3 py-1 rounded-full">
                    Callback Number: {busResult.contact_phone}
                  </p>
                )}
                <div className="w-full max-w-lg mt-2 p-4 rounded-xl bg-white border border-green-200 space-y-1.5">
                  <p className="text-sm font-bold text-[#00342b]">
                    You will receive a call soon from our side for confirmation.
                  </p>
                  <p className="text-sm font-semibold text-[#004d40]" lang="bn">
                    নিশ্চিতকরণের জন্য আমাদের পক্ষ থেকে শীঘ্রই আপনাকে কল করা হবে।
                  </p>
                </div>
                <a
                  href={`https://wa.me/${(busResult.operator_whatsapp || '').replace(/[^0-9]/g, '')}?text=Hello,%20I%20have%20submitted%20a%20whole%20bus%20booking%20on%20Pather%20Saathi.%20Reference:%20${busResult.booking_reference}.%20Vehicles:%20${encodeURIComponent(busResult.vehicle_names || '')}%20Phone:%20${encodeURIComponent(busResult.contact_phone || '')}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-2 button-gradient text-white px-6 py-3 rounded-xl font-bold hover:opacity-90 transition shadow-md"
                >
                  Confirm via WhatsApp
                </a>
              </div>
            )}

            {/* Removed Static Inline Button as requested */}

            {/* Smooth Sliding Floating Bar */}
            <div className={`fixed bottom-0 left-0 w-full bg-white shadow-[0_-10px_40px_-15px_rgba(0,0,0,0.15)] border-t border-gray-100 p-4 md:p-6 z-[100] flex justify-between items-center transition-transform duration-500 ease-[cubic-bezier(0.34,1.56,0.64,1)] ${(selectedBuses.length > 0 || busLoading) && platformSettings.whole_bus_booking_enabled ? 'translate-y-0' : 'translate-y-full'}`}>
              <div className="max-w-7xl mx-auto w-full flex justify-between items-center">
                <p className="text-sm md:text-base font-semibold text-[#3f4945]">
                  {busLoading
                    ? 'Processing your request — please wait...'
                    : `${selectedBuses.length} bus${selectedBuses.length > 1 ? 'es' : ''} selected`}
                </p>
                <button
                  type="submit"
                  disabled={busLoading || selectedBuses.length === 0}
                  aria-busy={busLoading || undefined}
                  className="button-gradient text-white px-6 py-3 md:px-10 md:py-4 rounded-xl font-bold hover:opacity-90 transition shadow-xl flex items-center justify-center gap-2 text-sm md:text-base hover:scale-105 active:scale-95 disabled:opacity-60 disabled:cursor-not-allowed disabled:hover:scale-100 disabled:active:scale-100"
                >
                  {busLoading ? (
                    <>
                      <span className="material-symbols-outlined animate-spin text-sm">progress_activity</span>
                      Processing Request...
                    </>
                  ) : (
                    'Request Charter'
                  )}
                </button>
              </div>
            </div>
          </div>

          <div className={`grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8 pb-32 ${!platformSettings.whole_bus_booking_enabled || busLoading ? 'opacity-60 pointer-events-none' : ''}`}>
            {sortedVehicles.map((bus, busIdx) => {
              const isReserved = reservedBusSet.has(bus.id);
              const selected =
                !isReserved &&
                !availabilityLoading &&
                platformSettings.whole_bus_booking_enabled &&
                selectedBuses.includes(bus.id);
              const busImages = getVehicleImages(bus);
              const activeImgIdx = busImages.length > 0 ? (cardImageIndexes[bus.id] ?? 0) % busImages.length : 0;
              const activeImgUrl = busImages[activeImgIdx] || null;
              const hasMultipleImages = busImages.length > 1;
              return (
                <div 
                  key={bus.id} 
                  onClick={() => toggleBusSelection(bus.id)}
                  aria-disabled={isReserved || availabilityLoading || undefined}
                  className={`bg-white rounded-[16px] overflow-hidden border ${
                    isReserved
                      ? 'border-gray-300 opacity-75 cursor-not-allowed'
                      : availabilityLoading
                        ? 'border-[#bfc9c4]/50 cursor-wait'
                        : selected
                          ? 'border-[#00affe] ring-2 ring-[#00affe] cursor-pointer hover:-translate-y-2'
                          : 'border-[#bfc9c4]/50 cursor-pointer hover:-translate-y-2'
                  } luminous-shadow group transition-all duration-300 relative`}
                >
                  <div className="relative h-56 overflow-hidden bg-gray-50 flex items-center justify-center">
                    {activeImgUrl ? (
                      <Image
                        key={activeImgUrl}
                        src={resolveStaticImage(activeImgUrl) || activeImgUrl}
                        alt={`${bus.name}${hasMultipleImages ? ` photo ${activeImgIdx + 1} of ${busImages.length}` : ''}`}
                        width={600}
                        height={400}
                        sizes="(max-width: 768px) 100vw, (max-width: 1200px) 50vw, 33vw"
                        loading={busIdx < 3 ? 'eager' : 'lazy'}
                        placeholder={typeof resolveStaticImage(activeImgUrl) === 'object' ? 'blur' : 'empty'}
                        className={`w-full h-full object-contain p-4 transition-transform duration-500 ${isReserved ? 'grayscale-[35%] opacity-80' : 'group-hover:scale-105'}`}
                      />
                    ) : (
                      <span className="material-symbols-outlined text-6xl text-gray-300">directions_bus</span>
                    )}
                    <div className="absolute top-4 left-4 bg-[#004d40]/90 text-white px-3 py-1 rounded-full text-[10px] font-bold tracking-widest uppercase shadow-sm">
                      Premium
                    </div>
                    {busImages.length > 0 && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setBusGallery({
                            name: bus.name,
                            registrationNumber: bus.registration_number,
                            seats: bus.capacity_seats,
                            features: bus.features,
                            images: busImages,
                            initialIndex: activeImgIdx,
                          });
                        }}
                        aria-label={`View ${busImages.length} photo${busImages.length === 1 ? '' : 's'} of ${bus.name}`}
                        className="absolute top-4 right-4 pointer-events-auto bg-black/65 hover:bg-black/85 text-white px-2.5 py-1 rounded-full text-[11px] font-bold flex items-center gap-1 shadow-sm backdrop-blur-xs transition"
                      >
                        <span className="material-symbols-outlined text-[14px]">photo_library</span>
                        {hasMultipleImages ? `${activeImgIdx + 1}/${busImages.length}` : 'View'}
                      </button>
                    )}
                    {hasMultipleImages && (
                      <>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setCardImageIndexes((prev) => ({
                              ...prev,
                              [bus.id]: (activeImgIdx - 1 + busImages.length) % busImages.length,
                            }));
                          }}
                          aria-label={`Previous photo of ${bus.name}`}
                          className="absolute left-2 top-1/2 -translate-y-1/2 z-10 pointer-events-auto w-8 h-8 rounded-full bg-black/60 hover:bg-black/85 text-white flex items-center justify-center transition shadow-md"
                        >
                          <span className="material-symbols-outlined text-[20px]">chevron_left</span>
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setCardImageIndexes((prev) => ({
                              ...prev,
                              [bus.id]: (activeImgIdx + 1) % busImages.length,
                            }));
                          }}
                          aria-label={`Next photo of ${bus.name}`}
                          className="absolute right-2 top-1/2 -translate-y-1/2 z-10 pointer-events-auto w-8 h-8 rounded-full bg-black/60 hover:bg-black/85 text-white flex items-center justify-center transition shadow-md"
                        >
                          <span className="material-symbols-outlined text-[20px]">chevron_right</span>
                        </button>
                        <div className="absolute bottom-2.5 left-1/2 -translate-x-1/2 flex items-center gap-1.5 pointer-events-auto">
                          {busImages.map((_, dotIdx) => (
                            <button
                              key={dotIdx}
                              type="button"
                              aria-label={`Show photo ${dotIdx + 1} of ${bus.name}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                setCardImageIndexes((prev) => ({ ...prev, [bus.id]: dotIdx }));
                              }}
                              className={`h-1.5 rounded-full transition-all ${
                                dotIdx === activeImgIdx ? 'w-4 bg-[#004d40]' : 'w-1.5 bg-[#004d40]/35 hover:bg-[#004d40]/60'
                              }`}
                            />
                          ))}
                        </div>
                      </>
                    )}
                  </div>

                  <div className="p-6 space-y-4">
                    <div className="flex justify-between items-start">
                      <div>
                        <h3 className="text-xl font-bold text-[#00342b]">{bus.name}</h3>
                        <p className="text-[#3f4945] text-xs font-medium mt-1">{bus.registration_number}</p>
                      </div>
                      <div className="bg-[#f2f4f5] px-3 py-1 rounded-lg text-center leading-tight">
                        <span className="text-[#006493] font-bold block text-lg">{bus.capacity_seats}</span>
                        <span className="text-[#3f4945] text-[9px] font-bold tracking-wider">SEATS</span>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-2 text-xs">
                      {bus.features?.split(',').map((feat, i) => (
                        <span key={i} className="font-semibold text-[#3f4945] bg-[#e1e3e4]/50 px-2 py-1 rounded-md">
                          {feat.trim()}
                        </span>
                      ))}
                    </div>

                    <button
                      type="button"
                      disabled={isReserved || availabilityLoading}
                      aria-disabled={isReserved || availabilityLoading || undefined}
                      className={`w-full py-3 rounded-xl font-semibold transition-all pointer-events-none flex items-center justify-center gap-1.5 ${
                        isReserved
                          ? 'bg-gray-200 text-gray-600 border border-gray-300'
                          : availabilityLoading
                            ? 'bg-gray-100 text-gray-500 border border-gray-200'
                            : selected
                              ? 'bg-[#00affe] text-white shadow-md'
                              : 'border-2 border-[#004d40]/10 text-[#00342b] hover:bg-[#004d40] hover:text-white'
                      }`}
                    >
                      {isReserved ? (
                        <>
                          <span className="material-symbols-outlined text-[17px]">event_busy</span>
                          Reserved
                        </>
                      ) : availabilityLoading ? (
                        <>
                          <span className="material-symbols-outlined animate-spin text-[16px]">progress_activity</span>
                          Checking...
                        </>
                      ) : selected ? (
                        'Selected ✓'
                      ) : (
                        'Select Bus'
                      )}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </form>
      </section>

      {/* Stats / Why Us Bento Grid */}
      <section className="py-20 bg-[#eceeef]">
        <div className="container mx-auto px-5 lg:px-10 max-w-7xl">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
            <div className="md:col-span-2 glass p-8 rounded-3xl border border-white/40 flex flex-col justify-between min-h-[200px] hover:-translate-y-1 hover:shadow-xl transition-all duration-300 cursor-default">
              <span className="material-symbols-outlined text-4xl text-[#006493]">security</span>
              <div className="mt-6">
                <h4 className="text-xl font-bold text-[#00342b]">Uncompromised Safety</h4>
                <p className="text-[#3f4945] text-sm mt-2">24/7 support and verified drivers to ensure your journey is always safe.</p>
              </div>
            </div>
            <div className="md:col-span-1 bg-white p-8 rounded-3xl flex flex-col items-center justify-center text-center border border-black/5 luminous-shadow hover:-translate-y-1 hover:shadow-xl transition-all duration-300 cursor-default">
              <span className="text-4xl lg:text-5xl font-bold text-gradient">98%</span>
              <p className="text-[#3f4945] text-sm font-bold mt-2">On-Time Arrival</p>
            </div>
            <div className="md:col-span-1 bg-white p-8 rounded-3xl flex flex-col items-center justify-center text-center border border-black/5 luminous-shadow hover:-translate-y-1 hover:shadow-xl transition-all duration-300 cursor-default">
              <span className="text-4xl lg:text-5xl font-bold text-gradient">15k+</span>
              <p className="text-[#3f4945] text-sm font-bold mt-2">Monthly Travelers</p>
            </div>
            <div className="md:col-span-4 lg:col-span-4 primary-gradient p-8 md:p-12 rounded-3xl text-white flex flex-col md:flex-row justify-between items-center gap-8 relative overflow-hidden">
              <div className="z-10 text-center md:text-left">
                <div className="inline-block bg-white/20 text-white text-xs font-bold px-3 py-1 rounded-full mb-3 uppercase tracking-wider backdrop-blur-md border border-white/30">Coming Soon</div>
                <h4 className="text-2xl font-bold">The Pather Saathi App</h4>
                <p className="text-[#e0f2f1] text-sm md:text-base mt-2 max-w-md">Book tickets and manage your trips seamlessly from your phone.</p>
              </div>
              <div className="z-10 flex flex-col sm:flex-row gap-4 w-full md:w-auto mt-4 md:mt-0">
                <div className="bg-[#00342b]/50 text-white/60 border border-white/20 px-5 py-3 rounded-xl flex items-center justify-center sm:justify-start gap-3 cursor-not-allowed transition w-full sm:w-auto">
                  <svg className="w-8 h-8 opacity-70 shrink-0" viewBox="0 0 24 24" fill="currentColor"><path d="M3.609 1.814L13.792 12 3.61 22.186a.996.996 0 0 1-.61-.92V2.734a1 1 0 0 1 .609-.92zm10.89 10.893l2.302 2.302-10.937 6.333 8.635-8.635zm3.199-3.199l2.302 2.302-2.302 2.302-2.624-2.302 2.624-2.302zM5.864 2.658L16.8 8.99l-2.302 2.302-8.634-8.634z" /></svg>
                  <div className="text-xs leading-tight text-left">COMING TO <br /><span className="text-base font-bold whitespace-nowrap">Google Play</span></div>
                </div>
                <div className="bg-[#00342b]/50 text-white/60 border border-white/20 px-5 py-3 rounded-xl flex items-center justify-center sm:justify-start gap-3 cursor-not-allowed transition w-full sm:w-auto">
                  <span className="material-symbols-outlined text-3xl opacity-70 shrink-0">phone_iphone</span>
                  <div className="text-xs leading-tight text-left">COMING TO <br /><span className="text-base font-bold whitespace-nowrap">App Store</span></div>
                </div>
              </div>
              <span className="material-symbols-outlined absolute -right-10 -bottom-20 text-[250px] text-white/10 hidden lg:block pointer-events-none">smartphone</span>
            </div>
          </div>
        </div>
      </section>

      {/* AI SEO FAQ Section */}
      {initialFaqs.length > 0 && (
        <section className="py-16 bg-white border-t border-[#bfc9c4]/30">
          <div className="container mx-auto px-5 lg:px-10 max-w-4xl">
            <h2 className="text-3xl font-bold text-[#00342b] mb-10 text-center">Frequently Asked Questions</h2>
            <div className="space-y-8">
              {initialFaqs.map((faq) => (
                <div
                  key={faq.id}
                  className="p-6 md:p-8 bg-[#f8fafb] rounded-3xl border border-[#e1e3e4] hover:shadow-md transition-shadow"
                >
                  <h3 className="text-lg md:text-xl font-bold text-[#00342b] mb-3 flex items-start gap-3">
                    <span className="material-symbols-outlined text-[#00affe] mt-0.5 shrink-0">help</span>
                    {faq.question}
                  </h3>
                  <p className="text-[#3f4945] leading-relaxed ml-0 md:ml-9 whitespace-pre-line">
                    {faq.answer}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {charterPhoneModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="charter-phone-modal-title"
          data-testid="charter-phone-modal"
          className="fixed inset-0 z-[140] bg-[#001712]/60 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget && !busLoading) {
              setCharterPhoneModalOpen(false);
            }
          }}
        >
          <form
            onSubmit={handleConfirmCharterSubmit}
            className="bg-white rounded-3xl shadow-2xl border border-white/70 w-full max-w-md overflow-hidden"
          >
            <div className="px-6 py-4 bg-gradient-to-r from-[#00342b] to-[#004d40] text-white flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 id="charter-phone-modal-title" className="text-lg font-extrabold flex items-center gap-2">
                  <span className="material-symbols-outlined text-[#00affe]">call</span>
                  Enter Your Phone Number
                </h3>
                <p className="text-xs text-white/80 mt-0.5">
                  {selectedBuses.length} bus{selectedBuses.length > 1 ? 'es' : ''} • {wholeBusTravelDate}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCharterPhoneModalOpen(false)}
                aria-label="Close phone number dialog"
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center transition shrink-0"
              >
                <span className="material-symbols-outlined text-[18px]">close</span>
              </button>
            </div>

            <div className="p-6 space-y-4">
              <div className="space-y-1 text-xs text-[#3f4945] leading-relaxed">
                <p>Please share your mobile number so our team can call you to confirm your booking.</p>
                <p className="font-medium text-[#004d40]" lang="bn">
                  বুকিং নিশ্চিত করতে কল করার জন্য অনুগ্রহ করে আপনার মোবাইল নম্বর দিন।
                </p>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="charterContactPhone" className="text-xs font-bold text-[#00342b]">
                  Mobile Number *
                </label>
                <div className={`flex items-center gap-2 rounded-xl border px-3.5 py-2.5 bg-[#f8fafb] focus-within:ring-2 transition ${
                  charterPhoneError
                    ? 'border-red-400 focus-within:ring-red-200'
                    : 'border-[#bfc9c4] focus-within:ring-[#00affe]'
                }`}>
                  <span className="text-sm font-bold text-[#3f4945] select-none">+91</span>
                  <input
                    id="charterContactPhone"
                    type="tel"
                    inputMode="numeric"
                    autoFocus
                    required
                    maxLength={14}
                    value={charterPhone}
                    onChange={(e) => {
                      setCharterPhone(e.target.value);
                      if (charterPhoneError) setCharterPhoneError(null);
                    }}
                    placeholder="98765 43210"
                    className="w-full bg-transparent outline-none text-base font-semibold text-[#00342b]"
                  />
                </div>
                {charterPhoneError && (
                  <p role="alert" className="text-xs font-semibold text-red-700">
                    {charterPhoneError}
                  </p>
                )}
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setCharterPhoneModalOpen(false)}
                  className="px-4 py-2.5 rounded-xl border border-[#bfc9c4]/60 text-[#3f4945] text-sm font-bold hover:bg-gray-50 transition"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busLoading || !normalizeIndianPhoneNumber(charterPhone).valid}
                  className="button-gradient text-white px-6 py-2.5 rounded-xl text-sm font-bold shadow-md hover:opacity-90 transition disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1.5"
                >
                  <span className="material-symbols-outlined text-[17px]">send</span>
                  Submit Request
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {busLoading && (
        <div
          role="status"
          aria-live="polite"
          data-testid="charter-loading-overlay"
          className="fixed inset-0 z-[150] bg-[#001712]/55 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="bg-white rounded-3xl shadow-2xl border border-white/70 px-8 py-7 max-w-sm w-full text-center flex flex-col items-center gap-3">
            <div className="w-12 h-12 rounded-full border-4 border-[#006493]/20 border-t-[#00affe] animate-spin" />
            <h3 className="text-lg font-extrabold text-[#00342b]">
              Processing Charter Request...
            </h3>
            <p className="text-xs text-[#3f4945] leading-relaxed">
              Please wait while we reserve your selected bus{selectedBuses.length > 1 ? 'es' : ''}. Do not click again or refresh the page.
            </p>
          </div>
        </div>
      )}

      {seatModalSchedule && (
        <SeatSelectionModal
          schedule={seatModalSchedule}
          travelDate={searchParams.travelDate}
          requestedSeatsHint={parseInt(searchParams.seats || '1', 10) || 1}
          pickupId={searchParams.pickupId}
          destinationId={searchParams.destinationId}
          onClose={() => setSeatModalSchedule(null)}
          onBooked={handleSeatBooked}
        />
      )}

      {busGallery && (
        <VehicleGalleryModal
          name={busGallery.name}
          registrationNumber={busGallery.registrationNumber}
          seats={busGallery.seats}
          features={busGallery.features}
          images={busGallery.images}
          initialIndex={busGallery.initialIndex}
          onClose={() => setBusGallery(null)}
        />
      )}
    </main>
  );
}