// The clause pages' name for the shared failure report. It lives in lib/ now, where My settings reads
// it too; this keeps the clause modules (and branches still adding to them) importing from here.
export { reportMutationFailure } from '@/lib/reportMutationFailure'
