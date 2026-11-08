package repository

import (
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	zlog "github.com/rs/zerolog/log"

	vdmserr "github.com/aieera/sedoc/pkg/errors"
)

// mapPgError translates pgx / pgconn errors into domain errors so that
// services never leak database specifics to their callers.
func mapPgError(err error) error {
	if err == nil {
		return nil
	}
	if errors.Is(err, pgx.ErrNoRows) {
		return vdmserr.Wrap(vdmserr.ErrNotFound, err)
	}
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) {
		switch pgErr.Code {
		case "23505": // unique_violation
			return vdmserr.Wrap(vdmserr.ErrAlreadyExists, err)
		case "23503": // foreign_key_violation
			// The caller only ever sees a sentence, and a 4xx is not logged
			// on the way out, so this line is what names the constraint.
			zlog.Warn().Str("constraint", pgErr.ConstraintName).Str("table", pgErr.TableName).
				Msg("foreign key violation")
			return vdmserr.ForeignKey(pgErr)
		case "23514": // check_violation
			return vdmserr.Wrap(vdmserr.Validation("", pgErr.Message), err)
		case "23502": // not_null_violation
			return vdmserr.Wrap(vdmserr.Validation(pgErr.ColumnName, "field is required"), err)
		}
	}
	return fmt.Errorf("database error: %w", err)
}
