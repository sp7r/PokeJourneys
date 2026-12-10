// Decoder for the MORT speech format of Pokémon Stadium 2's announcer. Ported from SubDrag's MORT decoder in N64-Tools (public domain, Unlicense).

function read16(buffer, address) {
  return (buffer[address] << 8) | buffer[address + 1];
}

function read32(buffer, address) {
  return ((buffer[address] << 24) | (buffer[address + 1] << 16) |
    (buffer[address + 2] << 8) | buffer[address + 3]) >>> 0;
}

function write16(buffer, address, data) {
  buffer[address] = (data >>> 8) & 0xFF;
  buffer[address + 1] = data & 0xFF;
}

function signed16(value) {
  return (value << 16) >> 16;
}

function readMortHeader(rom, offset) {
  if (!Number.isSafeInteger(offset) || offset < 0 || offset + 12 > rom.length ||
      rom[offset] !== 0x4D || rom[offset + 1] !== 0x4F ||
      rom[offset + 2] !== 0x52 || rom[offset + 3] !== 0x54) return null;
  return {
    frames: read16(rom, offset + 4),
    sampleRate: read16(rom, offset + 6),
    words: read32(rom, offset + 8),
  };
}

class MORTDecoder {
  constructor(rom, offset, header) {
    this.rom = rom;
    this.buffer800D2940Predictor = new Uint16Array(0xA0);
    this.smootherPredictorA = new Int16Array(8);
    this.smootherPredictorB = new Int16Array(8);
    this.sampleBuffer = new Int32Array(8);
    this.buffer800D2940Subtraction = 0x800D2940;
    this.buffer800D2AD8IntermediateValue = new Uint8Array(0x1400);
    this.buffer800D2AD8Subtraction = 0x800D2AD8;
    this.buffer800D3ED8MORTRawInputDataBuffer = new Uint8Array(0x1000);
    this.buffer800D4F20OutputBuffer = new Uint8Array(0x5000);
    this.buffer800D4F20Subtraction = 0x800D4F20;
    this.shortsSP60 = Array.from({ length: 4 }, () => new Uint16Array(0xD));
    this.shortsSPC8 = new Uint16Array(4);
    this.shortsSPD0 = new Uint16Array(4);
    this.stackBuffer2Offsets = new Uint16Array(4);
    this.shortsSPE0 = new Uint16Array(4);
    this.shortsSPE8 = new Uint16Array(8);
    this.stackBuffer2 = new Uint16Array(0x28);
    this.adjusters = new Int16Array(8);
    // A3, S0 through S7 are passed by reference during synthesis.
    this.registers = new Uint32Array(9);
    this.table8004867CValue1 = new Int8Array([-4, -3, -2, -2, -1, -1, -1, -1]);
    this.table8004867CValue2 = new Uint8Array([7, 7, 3, 7, 1, 3, 5, 7]);
    this.table80048738 = new Uint16Array([0x0CCD, 0x2CCD, 0x5333, 0x7FFF, 0x852A, 0]);
    this.pcmSamples = new Int16Array(Math.max(header.frames, 14) * 160);
    this.sampleCount = 0;
    this.currentInputData = 0;
    this.bitsleft = 0;
    this.currentOverallBitPosition = 0;
    this.variable800D2AD4ROMAddressMORTData = offset;
    this.variable800FCEFCROMMORTSoundAddress = offset;
  }

  Decode() {
    this.numberSkipResetPredictorCheck = 0;
    this.numberResetPredictor = 0;
    this.lastPredictorUpdateBase = 0;
    this.lastSampleValue = 0;
    this.currentSmootherPredictor = false;
    this.variable800D4ED8Amountofsoundleft1_FirstWord = 0;
    this.variable800D4EDA_3E80FirstWord = 0;
    this.variable800D4EDCAmountofCompressedWordsLeft_SecondWord = 0;
    this.variable800D4EE0 = 0;
    this.variable800D4EE4 = 0;
    this.variable800D4EE8 = 0;
    this.variable800D4EEC = 0;
    this.variable800D4EF0 = 0;
    this.variable800D4EF4 = 0;
    this.variable800D4EFCInputChunkCurrentReadBitPosition = 0;
    this.variable800D4F00InputChunkUsed = 0;
    this.variable800D4F04InputChunkAmountLeft = 0;
    this.variable800D4F08 = 0;
    this.variable800D4F0C = 0;
    this.variable800FCF2COutputBufferPointer800D4F20 = 0x800D4F20;
    this.variable800D4F10Status1 = 0;
    this.variable800D4F11Status2 = 4;
    this.variable800D4F12Status3 = 2;
    this.variable800FCED0 = 0;
    this.variable800FCEE8 = 0xB8;
    this.variable800FCEECCounter = 0x194;
    this.variable800FCEF0MORTStatus1 = 2;
    this.variable800FCEF1MORTStatus2 = 0;
    this.variable800FCF04 = 0;
    this.variable800FCF0CVolume = 0x7F;
    this.variable800FCF20 = 1;
    this.variable800FCF21 = 1;
    this.variable800FCF38CounterIncrementVariable1 = 0x1F8;
    this.variable800FCF3CCounterIncrementVariable2 = 0x1F8;
    this.variable800FCEDCPredictorPointer800D2940 = 0x800D2940;
    this.variable800FCF30CounterPlay1 = 0xFFFFFFFF;
    this.variable800FCF34CounterPlay2 = 0xFFFFFFFF;
    this.started = false;
    let endedLoopAmount = -1;
    let loops = 0;

    while (true) {
      if (this.variable800FCF30CounterPlay1 === 0xFFFFFFFF) {
        this.variable800FCF30CounterPlay1 = 0xB8;
        this.variable800FCF34CounterPlay2 = 0xB8;
      } else {
        for (let x = 0; x < 3; x++) {
          if (this.variable800FCF30CounterPlay1 >= 0x8A0) {
            this.variable800FCF30CounterPlay1 = 0xB8;
            this.variable800FCF34CounterPlay2 = 0xB8;
          } else {
            this.variable800FCF30CounterPlay1 = (this.variable800FCF30CounterPlay1 + 0xB8) >>> 0;
            this.variable800FCF34CounterPlay2 = (this.variable800FCF34CounterPlay2 + 0xB8) >>> 0;
          }
        }
      }

      // The reference runs only soundIndex 1; the other playback slot is disabled.
      if (this.variable800FCEF1MORTStatus2 !== 2) {
        const A0 = this.variable800FCF3CCounterIncrementVariable2;
        const V1 = this.variable800FCF34CounterPlay2;
        const V0 = this.variable800FCEECCounter;
        const S7 = (V1 < A0 ? ((A0 - V1) >>> 0) < V0 :
          ((0x8A0 - V0) >>> 0) < ((V1 - A0) >>> 0)) ? V0 : this.variable800FCEE8;

        this.Function80045780();
        if (this.variable800D4F11Status2 === 2) {
          this.Function80045A48();
          this.variable800FCED0 = 1;
          this.variable800FCF21 = 0;
        } else if (this.variable800FCEF1MORTStatus2 !== 0 &&
                   this.variable800FCEF1MORTStatus2 !== 3 && this.variable800D4F11Status2 === 4) {
          if (this.variable800FCF21 === 0) this.Function80045A68();
          this.variable800FCF21 = 1;
          this.variable800FCED0 = 0;
          this.variable800FCEF1MORTStatus2 = 2;
          this.ClearBuffer_Function80057FD0(0x800D2AD8, 0x1400);
          this.ClearBuffer_Function80057FD0(0x800D4F20, 0x1400);
        }

        this.Function800459E0(S7);
        // Four identical pairs of output writes form the reference's unrolled loop.
        const start = (this.variable800D4F08 - S7) >>> 0;
        for (let S1 = 0; S1 < S7; S1++) {
          const source = (((start + S1) >>> 0) % 0xA00) << 1;
          let value = Math.imul(this.variable800FCF04,
            signed16(read16(this.buffer800D2AD8IntermediateValue, source))) >>> 0;
          value = ((value >>> 7) << 16) >> 16;
          const target = (this.variable800FCF3CCounterIncrementVariable2 + (S1 << 1)) >>> 0;
          write16(this.buffer800D4F20OutputBuffer, (((target + 1) >>> 0) % 0x8A0) << 1, value);
          write16(this.buffer800D4F20OutputBuffer, (target % 0x8A0) << 1, value);
        }
        this.variable800FCF3CCounterIncrementVariable2 =
          ((this.variable800FCF3CCounterIncrementVariable2 + (S7 << 1)) >>> 0) % 0x8A0;

        if (this.variable800FCEF1MORTStatus2 === 0) {
          this.Function800456D0();
          this.variable800FCEF1MORTStatus2 = 4;
          if (this.variable800FCED0 !== 0) this.variable800FCED0 = 0;
          this.variable800FCF04 = this.variable800FCF0CVolume;
        }
      }

      loops++;
      if (this.started && (this.variable800D4F11Status2 === 4 || loops >= 2000)) {
        if (endedLoopAmount === -1) endedLoopAmount = loops + 1000;
        else if (loops > endedLoopAmount) break;
      }
      if (loops > 4096) throw new Error('MORT decoder did not start playback');
    }
    return this.pcmSamples.subarray(0, this.sampleCount);
  }

  Function80045780() {
    let S2 = this.variable800D4F12Status3;
    let V1 = 0;
    let S3 = 0;
    if (this.variable800D4F10Status1 !== 0) {
      const V0 = this.Function80056AD0();
      if ((V0 | 0) >= 0) {
        V1 = this.variable800D4F04InputChunkAmountLeft;
        if (V1 === 0) {
          const T9 = read32(this.buffer800D3ED8MORTRawInputDataBuffer, 4);
          const T0 = read32(this.buffer800D3ED8MORTRawInputDataBuffer, 8);
          this.variable800D4EFCInputChunkCurrentReadBitPosition = 0x60;
          this.variable800D4ED8Amountofsoundleft1_FirstWord = (T9 >>> 16) & 0xFFFF;
          this.variable800D4EDCAmountofCompressedWordsLeft_SecondWord = T0 & 0x00FFFFFF;
          this.variable800D4EDA_3E80FirstWord = T9 & 0xFFFF;
        }
        const words = this.variable800D4EDCAmountofCompressedWordsLeft_SecondWord;
        this.variable800D4F04InputChunkAmountLeft = (V1 + 0x400) >>> 0;
        this.variable800D4EDCAmountofCompressedWordsLeft_SecondWord =
          words < 0x100 ? 0 : (words - 0x100) >>> 0;
        this.variable800D4F10Status1 = 0;
      }
    }

    if (this.variable800D4F10Status1 === 0) {
      const status = this.variable800D4F11Status2;
      S3 = 1;
      if (status === 1 || status === 2 || status === 3) {
        V1 = this.variable800D4F04InputChunkAmountLeft;
        if (((V1 - this.variable800D4F00InputChunkUsed) >>> 0) < 0xC01) {
          const words = this.variable800D4EDCAmountofCompressedWordsLeft_SecondWord;
          const A2 = V1 === 0 ? 0x400 : words < 0x101 ? (words << 2) >>> 0 : 0x400;
          if ((A2 | 0) > 0) {
            this.variable800D4F10Status1 = S3 & 0xFF;
            this.Function800455DC((this.variable800D2AD4ROMAddressMORTData + V1) >>> 0,
              ((V1 & 0xFFF) >>> 3) << 3, A2);
          }
        }
      }

      let S1 = this.variable800D4F0C;
      V1 = (S1 - this.variable800D4F08) >>> 0;
      decodeFrames: {
        if (V1 >= 0x960) break decodeFrames;
        if (this.variable800D4F11Status2 !== S3 &&
            (this.variable800D4ED8Amountofsoundleft1_FirstWord | 0) <= 0) break decodeFrames;
        const available = (this.variable800D4F04InputChunkAmountLeft - this.variable800D4F00InputChunkUsed) >>> 0;
        if ((available | 0) <= 0 || (S2 | 0) <= 0) break decodeFrames;
        while (true) {
          this.Function80045FF0(((S1 % 0xA00) >>> 2) << 3);
          const position = this.variable800D4EFCInputChunkCurrentReadBitPosition;
          S1 = (this.variable800D4F0C + 0xA0) >>> 0;
          V1 = (S1 - this.variable800D4F08) >>> 0;
          let T7 = ((this.variable800D4ED8Amountofsoundleft1_FirstWord | 0) - 1) >>> 0;
          if ((T7 | 0) < 0) T7 = 0;
          this.variable800D4F00InputChunkUsed = ((position >>> 3) & -4) >>> 0;
          this.variable800D4F0C = S1;
          this.variable800D4ED8Amountofsoundleft1_FirstWord = T7 & 0xFFFF;
          S2 = (S2 - 1) >>> 0;
          if (V1 >= 0x960) break;
          if (this.variable800D4F11Status2 !== S3 && (T7 & 0xFFFF) <= 0) break;
          const remaining = (this.variable800D4F04InputChunkAmountLeft - this.variable800D4F00InputChunkUsed) >>> 0;
          if ((remaining | 0) <= 0 || (S2 | 0) <= 0) break;
        }
      }
    }
    if (this.variable800D4F11Status2 === S3 && V1 >= 0x8C0) {
      this.variable800D4F11Status2 = 2;
      this.started = true;
    }
  }

  Function800459E0(A1) {
    if (this.variable800D4F11Status2 !== 3) return 0;
    const V1 = this.variable800D4F08;
    const V0 = (this.variable800D4F0C - V1) >>> 0;
    let A2;
    if (A1 < V0) A2 = A1;
    else {
      A2 = V0;
      if ((this.variable800D4ED8Amountofsoundleft1_FirstWord | 0) <= 0) this.variable800D4F11Status2 = 4;
    }
    this.variable800D4F08 = (V1 + A2) >>> 0;
    return A2;
  }

  Function800456D0() {
    this.buffer800D2940Predictor.fill(0);
    this.numberSkipResetPredictorCheck = 0;
    this.numberResetPredictor = 0;
    this.lastPredictorUpdateBase = 0x28;
    this.lastSampleValue = 0;
    this.sampleBuffer.fill(0);
    this.currentSmootherPredictor = false;
    this.smootherPredictorA.fill(0);
    this.smootherPredictorB.fill(0);
    this.variable800D2AD4ROMAddressMORTData = this.variable800FCEFCROMMORTSoundAddress;
    this.Function8005E3A0(0x190, 1);
    if (this.variable800D2AD4ROMAddressMORTData !== 0) {
      this.variable800D4F11Status2 = 1;
      this.variable800D4F10Status1 = 0;
      this.variable800D4ED8Amountofsoundleft1_FirstWord = 0;
      this.variable800D4EDA_3E80FirstWord = 0;
      this.variable800D4EFCInputChunkCurrentReadBitPosition = 0;
      this.variable800D4F04InputChunkAmountLeft = 0;
      this.variable800D4F00InputChunkUsed = 0;
      this.variable800D4F0C = 0;
      this.variable800D4F08 = 0;
      this.variable800D4F12Status3 = 2;
    }
  }

  ClearBuffer_Function80057FD0(A0, A1) {
    if (A0 >= 0x800D2AD8 && A0 < 0x800D3ED8) {
      const start = (A0 - this.buffer800D2AD8Subtraction) >>> 0;
      this.buffer800D2AD8IntermediateValue.fill(0, start, start + A1);
    } else if (A0 >= 0x800D4F20 && A0 < 0x800D6320) {
      const start = (A0 - this.buffer800D4F20Subtraction) >>> 0;
      this.buffer800D4F20OutputBuffer.fill(0, start, start + A1);
    } else if (A1 !== 0) throw new Error('Support another buffer clear!!!');
  }

  Function8005E3A0(A1, A2) {
    this.variable800D4EE0 = 0x80079620;
    this.variable800D4EE4 = 0x80079620;
    this.variable800D4EE8 = 0;
    this.variable800D4EEC = 0;
    this.variable800D4EF0 = A2 >>> 0;
    this.variable800D4EF4 = A1 >>> 0;
  }

  Function800455DC(A0, A1, A2) {
    if (A0 + A2 > this.rom.length || A1 + A2 > this.buffer800D3ED8MORTRawInputDataBuffer.length) {
      throw new Error('MORT input read exceeds buffer bounds');
    }
    for (let x = 0; x < A2; x++) this.buffer800D3ED8MORTRawInputDataBuffer[A1 + x] = this.rom[A0 + x];
  }

  Function80056AD0() {
    this.Function80062A90();
    return 0;
  }

  Function80062A90() {}

  ReadBitsFrom80045FF0Buffer(numberBits) {
    if ((this.bitsleft | 0) >= numberBits + 1) {
      const bitmask = ((1 << numberBits) - 1) >>> 0;
      const returnValue = (this.currentInputData & bitmask) >>> 0;
      this.currentInputData >>>= numberBits;
      this.bitsleft = (this.bitsleft - numberBits) >>> 0;
      return returnValue & 0xFFFF;
    }
    let T6 = (1 << this.bitsleft) >>> 0;
    let T9 = (T6 - 1) >>> 0;
    this.currentOverallBitPosition = (this.currentOverallBitPosition + 0x20) >>> 0;
    let T8 = this.currentOverallBitPosition >>> 5;
    T6 = T8 & 0x3FF;
    let T7 = (T9 & this.currentInputData) >>> 0;
    T9 = (T6 << 2) >>> 0;
    T8 = T9;
    let returnValue = T7 & 0xFFFF;
    const T4 = numberBits >>> 0;
    this.currentInputData = read32(this.buffer800D3ED8MORTRawInputDataBuffer, T8);
    if (this.bitsleft !== T4) {
      T6 = (T4 - this.bitsleft) >>> 0;
      T9 = 1;
      T8 = (T9 << T6) >>> 0;
      T9 = (T8 - 1) >>> 0;
      T6 = (this.currentInputData & T9) >>> 0;
      T8 = (T6 << this.bitsleft) >>> 0;
      T6 = T7;
      T7 = (T6 | T8) >>> 0;
      returnValue = T7 & 0xFFFF;
    }
    T9 = (T4 - this.bitsleft) >>> 0;
    this.currentInputData >>>= T9;
    this.bitsleft = (this.bitsleft + (0x20 - numberBits)) >>> 0;
    return returnValue;
  }

  Function80045FF0(currentIntermediateValueOffset) {
    for (let y = 0; y < 4; y++) this.shortsSP60[y].fill(0);
    this.shortsSPC8.fill(0);
    this.shortsSPD0.fill(0);
    this.stackBuffer2Offsets.fill(0);
    this.shortsSPE0.fill(0);
    this.shortsSPE8.fill(0);
    this.currentOverallBitPosition = this.variable800D4EFCInputChunkCurrentReadBitPosition;
    const T9 = (((this.currentOverallBitPosition | 0) >> 5) & 0x3FF) << 2;
    const currentInputWord = read32(this.buffer800D3ED8MORTRawInputDataBuffer, T9);
    const bitsUsed = this.currentOverallBitPosition & 0x1F;
    this.bitsleft = (0x20 - bitsUsed) >>> 0;
    this.currentInputData = currentInputWord >>> bitsUsed;

    if (this.numberSkipResetPredictorCheck === 0 && this.numberResetPredictor === 0) {
      if (this.ReadBitsFrom80045FF0Buffer(1) !== 0) {
        this.numberResetPredictor = (this.ReadBitsFrom80045FF0Buffer(4) + 1) | 0;
      } else {
        this.numberSkipResetPredictorCheck = (this.ReadBitsFrom80045FF0Buffer(7) + 1) | 0;
      }
    }
    if (this.numberResetPredictor !== 0) {
      this.ClearBuffer_Function80057FD0((0x800D2AD8 + currentIntermediateValueOffset) >>> 0, 0x140);
      if (this.sampleCount + 160 > this.pcmSamples.length) throw new Error('MORT sample count exceeds header');
      this.pcmSamples.fill(0, this.sampleCount, this.sampleCount + 160);
      this.sampleCount += 160;
      this.numberResetPredictor = (this.numberResetPredictor - 1) | 0;
    } else {
      for (let x = 0; x < 8; x++) this.shortsSPE8[x] = this.ReadBitsFrom80045FF0Buffer(6 - (x >> 1));
      for (let x = 0; x < 4; x++) {
        this.shortsSPE0[x] = this.ReadBitsFrom80045FF0Buffer(7);
        this.shortsSPD0[x] = this.ReadBitsFrom80045FF0Buffer(2);
        this.stackBuffer2Offsets[x] = this.ReadBitsFrom80045FF0Buffer(2);
        this.shortsSPC8[x] = this.ReadBitsFrom80045FF0Buffer(6);
        for (let y = 0; y < 0xD; y++) this.shortsSP60[x][y] = this.ReadBitsFrom80045FF0Buffer(3);
      }
      this.numberSkipResetPredictorCheck = (this.numberSkipResetPredictorCheck - 1) | 0;
      this.Function80045C78(currentIntermediateValueOffset | 0);
    }
    const T6 = (((this.currentOverallBitPosition & -0x20) >>> 0) - this.bitsleft) >>> 0;
    this.variable800D4EFCInputChunkCurrentReadBitPosition = (T6 + 0x20) >>> 0;
    this.currentInputData = 0;
  }

  Function80045C78(currentIntermediateValueOffset) {
    this.stackBuffer2.fill(0);
    for (let x = 0; x < 4; x++) {
      this.Function80048590(signed16(this.shortsSPC8[x]) & 0xFFFF,
        signed16(this.stackBuffer2Offsets[x]) & 0xFFFF, this.shortsSP60[x]);
      this.Function80048684(signed16(this.shortsSPE0[x]) & 0xFFFF,
        signed16(this.shortsSPD0[x]) & 0xFFFF);
    }
    this.Function80045A80(currentIntermediateValueOffset >>> 0);
  }

  Function80048590(shortsSPC8Value, stackBuffer2Offset, shortsSP60) {
    let T0, T1;
    if (shortsSPC8Value < 8) {
      T0 = this.table8004867CValue1[shortsSPC8Value] >>> 0;
      T1 = this.table8004867CValue2[shortsSPC8Value];
    } else {
      T0 = ((shortsSPC8Value - 8) >> 3) >>> 0;
      T1 = shortsSPC8Value & 7;
    }
    T0 = (6 - T0) >>> 0;
    const T4 = (Math.imul(T1, 0x800) + 0x47FF) >>> 0;
    this.stackBuffer2.fill(0);
    for (let x = 0; x < 0xD; x++) {
      let T5 = ((Math.imul(Math.imul(signed16(shortsSP60[x]), 0x2000) - 0x7000, T4) + 0x4000) >> 0xF) >>> 0;
      T5 = (((T5 + (1 << ((T0 - 1) >>> 0))) | 0) >> T0) >>> 0;
      shortsSP60[x] = T5 & 0xFFFF;
      this.stackBuffer2[stackBuffer2Offset + x * 3] = signed16(shortsSP60[x]);
    }
  }

  Function80048684(shortsSPE0Value, shortsSPD0Value) {
    if (shortsSPE0Value >= 0x28 && (shortsSPE0Value | 0) <= 0x78) this.lastPredictorUpdateBase = shortsSPE0Value & 0xFFFF;
    for (let x = 0; x < 0x78; x++) this.buffer800D2940Predictor[x] = this.buffer800D2940Predictor[x + 0x28];
    for (let x = 0; x < 0x28; x++) {
      let T1 = signed16(this.buffer800D2940Predictor[0x78 - (this.lastPredictorUpdateBase | 0) + x]) >>> 0;
      T1 = ((Math.imul(T1, this.table80048738[shortsSPD0Value] & 0xFFFF) + 0x4000) >> 0xF) >>> 0;
      this.buffer800D2940Predictor[0x78 + x] = (T1 + signed16(this.stackBuffer2[x])) & 0xFFFF;
    }
  }

  Function80045A80(currentIntermediateValueOffset) {
    const smootherPredictor = this.currentSmootherPredictor ? this.smootherPredictorB : this.smootherPredictorA;
    const values = this.shortsSPE8;
    smootherPredictor[0] = ((Math.imul(Math.imul(signed16(values[0]) - 0x20, 0x400), 0x3333) + 0x4000) >> 0xF) << 1;
    smootherPredictor[1] = ((Math.imul(Math.imul(signed16(values[1]) - 0x20, 0x400), 0x3333) + 0x4000) >> 0xF) << 1;
    smootherPredictor[2] = ((Math.imul(Math.imul(signed16(values[2]) - 0x10, 0x400), 0x3333) - 0x332F000) >> 0xF) << 1;
    smootherPredictor[3] = ((Math.imul(Math.imul(signed16(values[3]) - 0x10, 0x400), 0x3333) + 0x04003C00) >> 0xF) << 1;
    smootherPredictor[4] = ((Math.imul(Math.imul(signed16(values[4]) - 8, 0x400), 0x4B17) + 0xFFC91B1C) >> 0xF) << 1;
    smootherPredictor[5] = ((Math.imul(Math.imul(signed16(values[5]) - 8, 0x400), 0x4444) + 0x03BBF800) >> 0xF) << 1;
    smootherPredictor[6] = ((Math.imul(Math.imul(signed16(values[6]) - 4, 0x400), 0x7ADE) + 0x147936C) >> 0xF) << 1;
    smootherPredictor[7] = ((Math.imul(Math.imul(signed16(values[7]) - 4, 0x400), 0x740C) + 0x40D6B40) >> 0xF) << 1;
    this.Function80048904(currentIntermediateValueOffset);
    this.currentSmootherPredictor = !this.currentSmootherPredictor;
  }

  Function80048904(currentIntermediateValueOffset) {
    for (let x = 0; x < 8; x++) this.registers[x + 1] = this.sampleBuffer[x];
    this.registers[0] = signed16(this.lastSampleValue);
    this.adjusters.fill(0);
    this.Function80048A58(0x80048AFC);
    this.Function80048740(currentIntermediateValueOffset, 0, 0xD);
    this.Function80048A58(0x80048B14);
    this.Function80048740((currentIntermediateValueOffset + 0x1A) >>> 0, 0xD, 0xE);
    this.Function80048A58(0x80048B24);
    this.Function80048740((currentIntermediateValueOffset + 0x36) >>> 0, 0x1B, 0xD);
    this.Function80048A58(0x80048B3C);
    this.Function80048740((currentIntermediateValueOffset + 0x50) >>> 0, 0x28, 0x78);
    for (let x = 0; x < 8; x++) this.sampleBuffer[x] = this.registers[x + 1];
    this.lastSampleValue = signed16(this.registers[0]) >>> 0;
  }

  CallT380048XXXFunction(T2, T3, T4) {
    if (T3 === 0x80048AFC) return this.Function80048AFC(T2, T4);
    if (T3 === 0x80048B14) return this.Function80048B14(T2, T4);
    if (T3 === 0x80048B24) return this.Function80048B24(T2, T4);
    if (T3 === 0x80048B3C) return this.Function80048B3C(T2);
    return T2 >>> 0;
  }

  Function80048AFC(T2, T4) {
    T2 = (((T2 | 0) >> 2) + ((T4 | 0) >> 1) + ((T4 | 0) >> 2)) >>> 0;
    return this.Function80048B3C(T2);
  }

  Function80048B14(T2, T4) {
    T2 = (((T2 | 0) >> 1) + ((T4 | 0) >> 1)) >>> 0;
    return this.Function80048B3C(T2);
  }

  Function80048B24(T2, T4) {
    T2 = (((T2 | 0) >> 1) + ((T4 | 0) >> 2) + ((T2 | 0) >> 2)) >>> 0;
    return this.Function80048B3C(T2);
  }

  Function80048B3C(T2) {
    let isNegative = false;
    if ((T2 | 0) < 0) {
      T2 = -(T2 | 0) >>> 0;
      isNegative = true;
    }
    if (T2 < 0x2B33) T2 = Math.imul(T2, 2) >>> 0;
    else if (T2 < 0x4E66) T2 = (T2 + 0x2B33) >>> 0;
    else T2 = (((T2 | 0) >> 2) + 0x6600) >>> 0;
    if (T2 > 0x7FFF) T2 = 0x7FFF;
    if (isNegative) T2 = -(T2 | 0) >>> 0;
    return T2 & 0xFFFF;
  }

  Function80048740(intermediateValueOffset, predictorBufferOffset, countValues) {
    let A3 = this.registers[0];
    let S0 = this.registers[1], S1 = this.registers[2], S2 = this.registers[3], S3 = this.registers[4];
    let S4 = this.registers[5], S5 = this.registers[6], S6 = this.registers[7], S7 = this.registers[8];
    const adjusters = this.adjusters;
    if (this.sampleCount + countValues > this.pcmSamples.length) throw new Error('MORT sample count exceeds header');
    for (let x = 0; x < countValues; x++) {
      let T2 = signed16(this.buffer800D2940Predictor[predictorBufferOffset + x]) >>> 0;
      T2 = (T2 - ((Math.imul(S7, adjusters[7] | 0) + 0x4000) >> 0xF)) >>> 0;
      T2 = (T2 - ((Math.imul(S6, adjusters[6] | 0) + 0x4000) >> 0xF)) >>> 0;
      S7 = (((Math.imul(adjusters[6] | 0, T2) + 0x4000) >> 0xF) + S6) >>> 0;
      T2 = (T2 - ((Math.imul(S5, adjusters[5] | 0) + 0x4000) >> 0xF)) >>> 0;
      S6 = (((Math.imul(adjusters[5] | 0, T2) + 0x4000) >> 0xF) + S5) >>> 0;
      T2 = (T2 - ((Math.imul(S4, adjusters[4] | 0) + 0x4000) >> 0xF)) >>> 0;
      S5 = (((Math.imul(adjusters[4] | 0, T2) + 0x4000) >> 0xF) + S4) >>> 0;
      T2 = (T2 - ((Math.imul(S3, adjusters[3] | 0) + 0x4000) >> 0xF)) >>> 0;
      S4 = (((Math.imul(adjusters[3] | 0, T2) + 0x4000) >> 0xF) + S3) >>> 0;
      T2 = (T2 - ((Math.imul(S2, adjusters[2] | 0) + 0x4000) >> 0xF)) >>> 0;
      S3 = (((Math.imul(adjusters[2] | 0, T2) + 0x4000) >> 0xF) + S2) >>> 0;
      T2 = (T2 - ((Math.imul(S1, adjusters[1] | 0) + 0x4000) >> 0xF)) >>> 0;
      S2 = (((Math.imul(adjusters[1] | 0, T2) + 0x4000) >> 0xF) + S1) >>> 0;
      T2 = (T2 - ((Math.imul(S0, adjusters[0] | 0) + 0x4000) >> 0xF)) >>> 0;
      S1 = (((Math.imul(adjusters[0] | 0, T2) + 0x4000) >> 0xF) + S0) >>> 0;
      S0 = T2;
      T2 = (T2 + ((Math.imul(0x6E14, A3) + 0x4000) >> 0xF)) >>> 0;
      A3 = T2;
      T2 = (T2 << 1) >>> 0;
      const AT = ((((T2 | 0) >> 0xF) + 1) >> 1) >>> 0;
      if (AT !== 0) T2 = (AT | 0) < 0 ? (-0x8000) >>> 0 : 0x7FFF;
      T2 &= 0xFFF8;
      write16(this.buffer800D2AD8IntermediateValue, (intermediateValueOffset + x * 2) >>> 0, T2);
      this.pcmSamples[this.sampleCount++] = T2 & 0xFFFF;
    }
    this.registers[0] = A3;
    this.registers[1] = S0;
    this.registers[2] = S1;
    this.registers[3] = S2;
    this.registers[4] = S3;
    this.registers[5] = S4;
    this.registers[6] = S5;
    this.registers[7] = S6;
    this.registers[8] = S7;
  }

  Function80048A58(algorithm) {
    const smootherPredictor1 = this.currentSmootherPredictor ? this.smootherPredictorB : this.smootherPredictorA;
    const smootherPredictor2 = this.currentSmootherPredictor ? this.smootherPredictorA : this.smootherPredictorB;
    for (let x = 0; x < 8; x++) {
      const T2 = signed16(smootherPredictor1[x]) >>> 0;
      const T4 = signed16(smootherPredictor2[x]) >>> 0;
      this.adjusters[x] = this.CallT380048XXXFunction(T2, algorithm, T4) & 0xFFFF;
    }
  }

  Function80045A48() {
    if (this.variable800D4F11Status2 === 2) this.variable800D4F11Status2 = 3;
  }

  Function80045A68() {
    this.variable800D4F11Status2 = 4;
  }
}

function decodeMort(rom, offset, length) {
  if (!(rom instanceof Uint8Array)) throw new TypeError('MORT ROM must be a Uint8Array');
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(length) || length < 12 ||
      offset + length > rom.length) throw new RangeError('MORT clip range exceeds ROM bounds');
  const header = readMortHeader(rom, offset);
  if (!header) throw new Error('Missing MORT magic');
  if (header.frames === 0 || header.sampleRate === 0 || header.words < 3) throw new Error('Invalid MORT header');
  if (header.words * 4 > length) throw new Error('MORT compressed words exceed clip length');
  const decoder = new MORTDecoder(rom, offset, header);
  return { sampleRate: header.sampleRate, samples: decoder.Decode() };
}

module.exports = { decodeMort, readMortHeader };
