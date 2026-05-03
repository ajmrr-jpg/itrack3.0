// ============================================
// ITRACK - Supabase Connection
// ============================================

const SUPABASE_URL = 'https://liwvgsmhqwccvbzhtbug.supabase.co'
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imxpd3Znc21ocXdjY3Ziemh0YnVnIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzc0MjU2NjcsImV4cCI6MjA5MzAwMTY2N30.TQAxUhqpfNwkMNDdjmNY3_zCBuqIKb5AhvyktucYtWk'

const { createClient } = window.supabase
const db = createClient(SUPABASE_URL, SUPABASE_ANON_KEY)

// ============================================
// AUTH HELPERS
// ============================================

async function signUp(email, password, fullName) {
  const { data, error } = await db.auth.signUp({
    email, password, options: { data: { full_name: fullName } }
  })
  return { data, error }
}

async function signIn(email, password) {
  const { data, error } = await db.auth.signInWithPassword({ email, password })
  return { data, error }
}

async function signOut() {
  const { error } = await db.auth.signOut()
  return { error }
}

async function getCurrentUser() {
  const { data: { user } } = await db.auth.getUser()
  return user
}

async function getUserProfile() {
  const user = await getCurrentUser()
  if (!user) return null
  const { data, error } = await db.from('users').select('*').eq('id', user.id).single()
  return { data, error }
}

// ============================================
// CLASSES HELPERS
// ============================================

async function getMyClasses() {
  const { data, error } = await db.from('classes').select('*, class_members(role, status)')
  return { data, error }
}

async function createClass(name, description, settings = {}) {
  const user = await getCurrentUser()
  const { data, error } = await db.from('classes').insert({
    created_by: user.id, name, description,
    attendance_type: settings.attendance_type || 'AM/PM In/Out',
    fine_amount: settings.fine_amount || 50.00,
    require_approval: settings.require_approval || false,
    include_admin_in_attendance: settings.include_admin_in_attendance ?? true,
    payment_details: settings.payment_details || null
  }).select().single()
  if (data) {
    await db.from('class_members').insert({ class_id: data.id, user_id: user.id, role: 'admin', status: 'approved' })
  }
  return { data, error }
}

async function joinClass(joinCode) {
  const user = await getCurrentUser()
  const { data: classData, error: classError } = await db.from('classes').select('*').eq('join_code', joinCode.toUpperCase()).single()
  if (classError) return { data: null, error: { message: 'Class not found.' } }
  const status = classData.require_approval ? 'pending' : 'approved'
  const { data, error } = await db.from('class_members').insert({ class_id: classData.id, user_id: user.id, status }).select().single()
  return { data, error, classData }
}

// ============================================
// EVENTS HELPERS
// ============================================

async function getEvents(classId) {
  const { data, error } = await db.from('events').select('*').eq('class_id', classId).order('event_date', { ascending: false })
  return { data, error }
}

async function addEvent(classId, name, description, eventDate) {
  const { data, error } = await db.from('events').insert({ class_id: classId, name, description, event_date: eventDate }).select().single()
  return { data, error }
}

// ============================================
// ATTENDANCE HELPERS
// ============================================

async function getAttendance(eventId) {
  const { data, error } = await db.from('attendance_records').select('*, users(id, name, avatar_url)').eq('event_id', eventId)
  return { data, error }
}

async function saveAttendance(eventId, userId, timeSlot) {
  const { data, error } = await db.from('attendance_records').upsert(
    { event_id: eventId, user_id: userId, [timeSlot]: new Date().toISOString() },
    { onConflict: 'event_id,user_id' }
  ).select().single()
  return { data, error }
}

// ============================================
// FINES HELPERS
// ============================================

async function getFines(eventId) {
  const { data, error } = await db.from('fines').select('*, users(id, name, avatar_url)').eq('event_id', eventId)
  return { data, error }
}

async function getMyFines(classId) {
  const user = await getCurrentUser()
  const { data, error } = await db.from('fines').select('*').eq('class_id', classId).eq('user_id', user.id)
  return { data, error }
}

async function markFinePaid(fineId) {
  const { data, error } = await db.from('fines').update({ status: 'paid', verified_at: new Date().toISOString() }).eq('id', fineId).select().single()
  return { data, error }
}

// ============================================
// ANNOUNCEMENTS HELPERS
// ============================================

async function getAnnouncements(classId) {
  const { data, error } = await db.from('announcements').select('*, users(name)').eq('class_id', classId).order('created_at', { ascending: false })
  return { data, error }
}

async function postAnnouncement(classId, title, body) {
  const user = await getCurrentUser()
  const { data, error } = await db.from('announcements').insert({ class_id: classId, created_by: user.id, title, body }).select().single()
  return { data, error }
}