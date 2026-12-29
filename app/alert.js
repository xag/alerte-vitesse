/** Ce que l'app décide à chaque mesure : au-dessus de la limite ou non, et s'il faut sonner. Les règles de l'app Android (SpeedService.fix). */
export class Alert {
  constructor() { this.overCount = this.underCount = this.lowerCount = 0; this.exceeding = this.rang = this.wasZone = false; this.chimedAt = this.exceededLimit = 0; this.lastRing = -Infinity; }

  /** `speed` en m/s, ou null ; `limit` en km/h, -1 si inconnue ; `repeat` : 'once', '15s', '3s' ou 'faster' ; `zone` : dans une zone de danger ; `zoneTolerance` : la tolérance de ces zones, -1 pour la même ;
   * `zones`, le carillon de ces zones : 'same', 'loud', 'other', 'both', ou 'only' (il ne sonne que là). `ring` rend le son à jouer ;
   * `first` : le premier carillon d'un dépassement, ou d'une limite plus basse. */
  fix(now, speed, limit, { tolerance, zoneTolerance = -1, repeat, zones = 'same' }, zone = false) {
    const kmh = speed == null || speed < 0 ? -1 : Math.round(speed * 3.6);
    const above = kmh >= 0 && limit >= 0 && kmh > limit + (zone && zoneTolerance >= 0 ? zoneTolerance : tolerance);
    this.overCount = above ? this.overCount + 1 : 0;
    this.underCount = above ? 0 : this.underCount + 1;
    const over = this.overCount >= 2;                       // deux mesures de suite, pour ignorer un saut du GPS
    // Entrer dans une zone en dépassant déjà : le carillon choisi pour les zones sonne.
    if (zone && !this.wasZone && zones !== 'same') this.exceeding = false;
    this.wasZone = zone;
    let ring = false, back = false, first = false;
    if (over && (zone || zones !== 'only')) {
      this.lowerCount = this.exceeding && limit < this.exceededLimit ? this.lowerCount + 1 : 0;
      if (!this.exceeding || this.lowerCount >= 2) {         // on vient de passer au-dessus, ou la limite a baissé
        ring = first = this.exceeding = true;
        this.exceededLimit = limit;
        this.lowerCount = 0;
      } else if (repeat === '15s') ring = now - this.lastRing >= 15000;
      else if (repeat === 'faster') ring = kmh >= this.chimedAt + 5;
      else if (repeat !== 'once') ring = now - this.lastRing >= 3000;
      if (ring) { this.lastRing = now; this.chimedAt = kmh; }
    }
    // Deux mesures de suite sous la limite après un carillon : on est repassé dessous.
    if (ring) this.rang = true;
    else if (this.rang && this.underCount >= 2) { this.rang = false; back = kmh >= 0 && limit >= 0; }
    // Le dépassement est fini après cinq mesures en dessous : une vitesse qui oscille autour de la limite n'en fait pas un nouveau.
    if (this.underCount >= 5) this.exceeding = false;
    return { kmh, over, ring: ring && (zone && zones !== 'only' ? zones : 'same'), back, first };
  }

  /** Le GPS s'est tu : après un tunnel, un excès de vitesse sonne de nouveau. */
  lost() { this.overCount = 0; this.exceeding = this.rang = this.wasZone = false; }
}
