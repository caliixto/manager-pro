import { ComponentFixture, TestBed } from '@angular/core/testing';

import { CampoEnVivo } from './campo-en-vivo';

describe('CampoEnVivo', () => {
  let component: CampoEnVivo;
  let fixture: ComponentFixture<CampoEnVivo>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [CampoEnVivo],
    }).compileComponents();

    fixture = TestBed.createComponent(CampoEnVivo);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
